//! Remote-asset localization for the Reflect Classic import.
//!
//! Reflect Classic notes link attachments straight at Firebase Storage and
//! Reflect's asset CDN. An import must not leave a graph depending on Reflect Classic's
//! infrastructure, so every such URL is downloaded into the graph's `assets/`
//! directory and the markdown link is rewritten to the relative `assets/…`
//! path.
//!
//! One bad attachment never stops an import. A 4xx means the asset is gone (or
//! the token was revoked), so it fails at once; a network-level failure, 429 or
//! 5xx is transient, so it is retried first. Either way the note keeps its
//! remote link and the failure is counted. Only when downloads fail across the
//! board (offline, or an outage) does the whole import abort, *before any
//! graph write*, so the user can run it again.

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reflect_types::{AppError, AppResult};
use reflect_utils::sha256_hex;
use tokio::task::JoinSet;

use super::io::{atomic_write_bytes, file_occupied};
use super::resolve::resolve;

/// Only asset links on Reflect Classic's storage hosts are localized; every
/// other URL in the export is an ordinary link and imports untouched.
pub const V1_ASSET_URL_PREFIXES: &[&str] = &[
    "https://firebasestorage.googleapis.com/",
    "https://reflect-assets.app/v1/users/",
];

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Per-read stall timeout. There is deliberately no whole-request timeout so
/// a large video on a slow connection still finishes.
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const CONCURRENT_DOWNLOADS: usize = 6;
/// How often a running import checks whether to stop its downloads.
const STOP_CHECK_INTERVAL: Duration = Duration::from_millis(100);
/// Waits before each retry of a transiently failing download.
#[cfg(not(test))]
const RETRY_DELAYS: [Duration; 3] = [
    Duration::from_secs(1),
    Duration::from_secs(3),
    Duration::from_secs(8),
];
#[cfg(test)]
const RETRY_DELAYS: [Duration; 3] = [Duration::from_millis(1); 3];
/// This many downloads in a row failing all their retries means the connection
/// or the host is down, not that these attachments are broken.
pub(crate) const MAX_FAILURES_IN_A_ROW: usize = 2 * CONCURRENT_DOWNLOADS;

/// One remote-asset URL occurrence inside a markdown file.
pub struct RemoteSpan {
    /// Byte offset of the first URL character in the markdown.
    pub start: usize,
    /// Byte offset one past the last URL character.
    pub end: usize,
    /// The URL with markdown escapes removed (`\&` → `&`), ready to fetch.
    pub url: String,
}

/// What a download attempt produced for one URL.
pub enum DownloadOutcome {
    /// Bytes staged in `.reflect/tmp`, waiting for the import to persist them.
    Fetched(FetchedAsset),
    /// The attachment is gone, or kept failing; the note keeps the remote link.
    Unavailable,
}

pub struct FetchedAsset {
    pub file: tempfile::TempPath,
    /// Sanitized filename the asset would like under `assets/` (collision
    /// suffixes are decided later, against the live graph).
    pub desired_name: String,
}

/// Find every remote-asset URL in `markdown` that starts with one of
/// `prefixes`.
///
/// Reflect Classic exports escape URL punctuation the CommonMark way (`?alt=media\&token=`),
/// so the span keeps the escaped bytes (for splicing) while `url` holds the
/// unescaped form (for fetching). A span ends at whitespace or any character
/// that terminates a markdown link destination.
pub fn scan_remote_spans<P: AsRef<str>>(markdown: &str, prefixes: &[P]) -> Vec<RemoteSpan> {
    let mut spans = Vec::new();
    let mut from = 0;
    while let Some((start, prefix)) = prefixes
        .iter()
        .filter_map(|candidate| {
            let prefix = candidate.as_ref();
            markdown[from..]
                .find(prefix)
                .map(|found| (from + found, prefix))
        })
        .min_by_key(|(start, _)| *start)
    {
        let mut url = String::new();
        let mut cursor = start;
        let mut chars = markdown[start..].char_indices().peekable();
        while let Some((offset, ch)) = chars.next() {
            cursor = start + offset;
            if ch == '\\' {
                match chars.peek() {
                    Some(&(_, next)) if next.is_ascii_punctuation() => {
                        url.push(next);
                        let (next_offset, _) = chars.next().expect("peeked");
                        cursor = start + next_offset + next.len_utf8() - 1;
                        continue;
                    }
                    // A lone trailing backslash is markdown's hard line
                    // break, not part of the URL.
                    _ => {
                        cursor -= 1;
                        break;
                    }
                }
            }
            if ch.is_whitespace() || matches!(ch, ')' | ']' | '<' | '>' | '"' | '\'' | '`') {
                cursor -= 1;
                break;
            }
            url.push(ch);
            cursor = start + offset + ch.len_utf8() - 1;
        }
        let end = cursor + 1;
        if url.len() > prefix.len() {
            spans.push(RemoteSpan { start, end, url });
        }
        from = end.max(start + 1);
    }
    spans
}

/// Replace the remote spans of `markdown` whose URL has a localized path in
/// `replacements` (URL → `assets/…`). URLs without a replacement (failed
/// downloads) keep their remote form.
pub fn rewrite_markdown<P: AsRef<str>>(
    markdown: &str,
    prefixes: &[P],
    replacements: &HashMap<String, String>,
) -> String {
    let mut result = markdown.to_string();
    for span in scan_remote_spans(markdown, prefixes).into_iter().rev() {
        if let Some(local) = replacements.get(&span.url) {
            result.replace_range(span.start..span.end, local);
        }
    }
    result
}

/// Which local file each downloaded attachment became, kept in the graph across
/// imports. When a download fails, an import reuses the file an earlier one
/// saved. Without the record, a repeat import can only leave the remote link.
#[derive(Default)]
pub struct ImportedAssets {
    /// SHA-256 of the remote URL → `assets/…` path. Hashed because the URL holds
    /// the attachment's access key.
    paths: HashMap<String, String>,
}

impl ImportedAssets {
    pub fn load(root: &Path) -> Self {
        let paths = match std::fs::read(imported_assets_file(root)) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|err| {
                tracing::warn!(%err, "ignoring an unreadable record of imported attachments");
                HashMap::new()
            }),
            Err(_) => HashMap::new(),
        };
        Self { paths }
    }

    /// The local path of an attachment from an earlier import, if it is still there.
    pub fn local_path(&self, root: &Path, url: &str) -> Option<String> {
        let path = self.paths.get(&sha256_hex(url.as_bytes()))?;
        if path.strip_prefix("assets/")?.contains('/') {
            return None;
        }
        let target = resolve(root, path).ok()?;
        // A symlink could show another file of the graph as the attachment.
        let there = match std::fs::symlink_metadata(&target) {
            Ok(metadata) => metadata.is_file(),
            Err(_) => file_occupied(&target),
        };
        there.then(|| path.clone())
    }

    /// Add this import's downloads (URL → `assets/…` path) and save.
    pub fn record(&mut self, root: &Path, downloads: &HashMap<String, String>) -> AppResult<()> {
        for (url, path) in downloads {
            self.paths.insert(sha256_hex(url.as_bytes()), path.clone());
        }
        let bytes = serde_json::to_vec(&self.paths).map_err(|err| AppError::io(err.to_string()))?;
        atomic_write_bytes(root, &imported_assets_file(root), &bytes)?;
        Ok(())
    }
}

fn imported_assets_file(root: &Path) -> PathBuf {
    root.join(".reflect").join("imported-assets.json")
}

/// The URLs of `urls` that the note `markdown` links.
pub fn linked_urls<P: AsRef<str>>(
    markdown: &str,
    prefixes: &[P],
    urls: &HashSet<String>,
) -> HashSet<String> {
    scan_remote_spans(markdown, prefixes)
        .into_iter()
        .map(|span| span.url)
        .filter(|url| urls.contains(url))
        .collect()
}

/// Replace graph-relative `assets/…` references in `markdown` per
/// `replacements` (old relative path → new relative path), for a zip-borne
/// asset that lands under a suffixed name. Only spans opening a
/// link destination count (preceded by `(`, `<`, a quote, whitespace, or the
/// start of the text), and only exact whole-path matches are rewritten.
pub fn rewrite_asset_paths(markdown: &str, replacements: &HashMap<String, String>) -> String {
    if replacements.is_empty() {
        return markdown.to_string();
    }
    let mut result = markdown.to_string();
    for span in scan_remote_spans(markdown, &["assets/"]).into_iter().rev() {
        let opens_destination = markdown[..span.start]
            .chars()
            .next_back()
            .is_none_or(|before| {
                before.is_whitespace() || matches!(before, '(' | '<' | '"' | '\'')
            });
        if !opens_destination {
            continue;
        }
        if let Some(renamed) = replacements.get(&span.url) {
            result.replace_range(span.start..span.end, renamed);
        }
    }
    result
}

/// Why a download attempt produced no outcome.
enum FetchError {
    /// A connection failure, 429 or 5xx, which a retry may get past.
    Transient,
    /// The request cannot succeed (a redirect loop, say).
    Broken,
    /// This device failed (the staging disk is full, say).
    Local(AppError),
}

impl From<std::io::Error> for FetchError {
    fn from(err: std::io::Error) -> Self {
        Self::Local(err.into())
    }
}

impl From<reqwest::Error> for FetchError {
    fn from(err: reqwest::Error) -> Self {
        // The URL holds the attachment's access key. `Debug` prints the source
        // chain, which `Display` leaves out.
        let err = err.without_url();
        tracing::warn!(error = ?err, "Reflect Classic asset download failed");
        match AppError::from(err) {
            AppError::Network { .. } => Self::Transient,
            _ => Self::Broken,
        }
    }
}

/// Where the downloads stand.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DownloadProgress {
    /// Downloads that finished or were given up on.
    pub settled: usize,
    pub total: usize,
    /// Bytes received so far, over every attempt.
    pub received_bytes: u64,
    /// Downloads that failed at least once and have not settled yet.
    pub retrying: usize,
}

pub type OnDownloadProgress = Arc<dyn Fn(DownloadProgress) + Send + Sync>;

/// The shortest time between two reports that only carry more bytes.
const BYTES_REPORT_INTERVAL: Duration = Duration::from_millis(250);

/// The [`DownloadProgress`] the workers share. Reports go out under the lock,
/// so they arrive in order.
struct ProgressReporter {
    state: Mutex<(DownloadProgress, Instant)>,
    on_progress: OnDownloadProgress,
}

impl ProgressReporter {
    fn new(total: usize, on_progress: OnDownloadProgress) -> Self {
        let progress = DownloadProgress {
            total,
            ..DownloadProgress::default()
        };
        Self {
            state: Mutex::new((progress, Instant::now())),
            on_progress,
        }
    }

    fn update(&self, min_interval: Duration, change: impl FnOnce(&mut DownloadProgress)) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let (progress, reported_at) = &mut *state;
        change(progress);
        if reported_at.elapsed() >= min_interval {
            *reported_at = Instant::now();
            (self.on_progress)(*progress);
        }
    }

    fn received(&self, bytes: usize) {
        self.update(BYTES_REPORT_INTERVAL, |progress| {
            progress.received_bytes += bytes as u64;
        });
    }

    fn retry_started(&self) {
        self.update(Duration::ZERO, |progress| progress.retrying += 1);
    }

    fn settled(&self, retried: bool) {
        self.update(Duration::ZERO, |progress| {
            progress.settled += 1;
            if retried {
                progress.retrying -= 1;
            }
        });
    }
}

/// What the download workers have settled so far.
#[derive(Default)]
struct Downloads {
    outcomes: HashMap<String, DownloadOutcome>,
    /// Whether the host gave a definite answer (the file, or a 4xx) for any URL.
    any_answered: bool,
    failures_in_a_row: usize,
}

impl Downloads {
    /// Record one URL's final result. Errors when the import cannot go on.
    fn settle(
        &mut self,
        url: String,
        result: Result<DownloadOutcome, FetchError>,
    ) -> AppResult<()> {
        let outcome = match result {
            Ok(outcome) => {
                self.any_answered = true;
                self.failures_in_a_row = 0;
                outcome
            }
            Err(FetchError::Transient | FetchError::Broken) => {
                self.failures_in_a_row += 1;
                if self.failures_in_a_row >= MAX_FAILURES_IN_A_ROW {
                    return Err(downloads_unreachable());
                }
                DownloadOutcome::Unavailable
            }
            Err(FetchError::Local(err)) => return Err(err),
        };
        self.outcomes.insert(url, outcome);
        Ok(())
    }
}

/// The user reads this message in the import dialog.
fn downloads_unreachable() -> AppError {
    AppError::Network {
        message: "Couldn't download your attachments from Reflect Classic, so nothing was changed. Check your internet connection and try again.".to_string(),
    }
}

/// Download every URL into `staging`, a few at a time. Returns the outcome
/// per URL, or an error when downloads fail across the board or a local write
/// fails, in which case nothing survives (the staged temp files delete on
/// drop) and the import can be retried.
/// `cancelled` stops the downloads and also returns an error, so a cancelled
/// import never proceeds to writes; `on_progress` hears about every settled URL
/// and every retry, and about received bytes a few times a second.
pub async fn download_remote_assets(
    staging: &Path,
    urls: Vec<String>,
    user_agent: &str,
    cancelled: Arc<AtomicBool>,
    on_progress: OnDownloadProgress,
) -> AppResult<HashMap<String, DownloadOutcome>> {
    if urls.is_empty() {
        return Ok(HashMap::new());
    }
    let reporter = Arc::new(ProgressReporter::new(urls.len(), on_progress));
    let client = reflect_utils::http::client_builder()
        .redirect(reqwest::redirect::Policy::limited(5))
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .user_agent(user_agent)
        .build()?;

    let queue = Arc::new(Mutex::new(urls));
    let results = Arc::new(Mutex::new(Ok(Downloads::default())));
    let workers = CONCURRENT_DOWNLOADS.min(lock(&queue)?.len());
    let mut tasks = JoinSet::new();
    for _ in 0..workers {
        let queue = Arc::clone(&queue);
        let results = Arc::clone(&results);
        let cancelled = Arc::clone(&cancelled);
        let reporter = Arc::clone(&reporter);
        let client = client.clone();
        let staging = staging.to_path_buf();
        tasks.spawn(async move {
            loop {
                let Some(url) = next_url(&queue, &results, &cancelled) else {
                    return;
                };
                let (result, retried) =
                    fetch_asset_with_retries(&client, &url, &staging, &reporter).await;
                {
                    let Ok(mut results) = results.lock() else {
                        return;
                    };
                    let Ok(downloads) = results.as_mut() else {
                        return;
                    };
                    if let Err(err) = downloads.settle(url, result) {
                        *results = Err(err);
                        return;
                    }
                }
                reporter.settled(retried);
            }
        });
    }
    // Stop at once on a cancel or an error: a download can stall for a minute,
    // and a large one can run for many.
    loop {
        match tokio::time::timeout(STOP_CHECK_INTERVAL, tasks.join_next()).await {
            Ok(None) => break,
            Ok(Some(joined)) => {
                joined.map_err(|err| AppError::io(format!("asset download task failed: {err}")))?;
            }
            Err(_) => {}
        }
        if cancelled.load(Ordering::SeqCst) || lock(&results)?.is_err() {
            tasks.shutdown().await;
            break;
        }
    }
    if cancelled.load(Ordering::SeqCst) {
        return Err(AppError::io("import cancelled"));
    }
    let downloads = Arc::into_inner(results)
        .and_then(|mutex| mutex.into_inner().ok())
        .ok_or_else(|| AppError::io("asset download state lock poisoned"))??;
    if !downloads.any_answered {
        return Err(downloads_unreachable());
    }
    Ok(downloads.outcomes)
}

fn lock<T>(mutex: &Arc<Mutex<T>>) -> AppResult<std::sync::MutexGuard<'_, T>> {
    mutex
        .lock()
        .map_err(|_| AppError::io("asset download state lock poisoned"))
}

/// Pop the next URL, or `None` once the queue is drained, another worker
/// already recorded an error, or the import was cancelled.
fn next_url(
    queue: &Arc<Mutex<Vec<String>>>,
    results: &Arc<Mutex<AppResult<Downloads>>>,
    cancelled: &Arc<AtomicBool>,
) -> Option<String> {
    if cancelled.load(Ordering::SeqCst) || results.lock().ok()?.is_err() {
        return None;
    }
    queue.lock().ok()?.pop()
}

/// [`fetch_asset`], retrying transient failures until [`RETRY_DELAYS`] runs
/// out. Also returns whether it had to retry.
async fn fetch_asset_with_retries(
    client: &reqwest::Client,
    url: &str,
    staging: &Path,
    reporter: &ProgressReporter,
) -> (Result<DownloadOutcome, FetchError>, bool) {
    let mut retried = false;
    for delay in RETRY_DELAYS {
        match fetch_asset(client, url, staging, reporter).await {
            Err(FetchError::Transient) => {
                if !retried {
                    retried = true;
                    reporter.retry_started();
                }
                tokio::time::sleep(delay).await;
            }
            settled => return (settled, retried),
        }
    }
    (fetch_asset(client, url, staging, reporter).await, retried)
}

async fn fetch_asset(
    client: &reqwest::Client,
    url: &str,
    staging: &Path,
    reporter: &ProgressReporter,
) -> Result<DownloadOutcome, FetchError> {
    let mut response = client.get(url).send().await?;
    let status = response.status();
    if status.is_server_error() || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        tracing::warn!(%status, "Reflect Classic asset download failed");
        return Err(FetchError::Transient);
    }
    if !status.is_success() {
        tracing::warn!(%status, "Reflect Classic asset is gone; keeping the remote link");
        return Ok(DownloadOutcome::Unavailable);
    }

    let desired_name = sanitize_asset_file_name(&original_name(&response, url));
    let mut file = tempfile::NamedTempFile::new_in(staging)?;
    while let Some(chunk) = response.chunk().await? {
        file.as_file_mut().write_all(&chunk)?;
        reporter.received(chunk.len());
    }
    file.as_file().sync_all()?;
    Ok(DownloadOutcome::Fetched(FetchedAsset {
        file: file.into_temp_path(),
        desired_name,
    }))
}

/// The best original filename available: the `Content-Disposition` filename
/// Firebase Storage serves (the name the attachment was uploaded with), else
/// the object id from the URL path. Either way, a name without an extension
/// gets one inferred from the response's `Content-Type`: Reflect Classic stored
/// many attachments under their bare content id.
fn original_name(response: &reqwest::Response, url: &str) -> String {
    let name = response
        .headers()
        .get(reqwest::header::CONTENT_DISPOSITION)
        .and_then(|value| value.to_str().ok())
        .and_then(content_disposition_filename)
        .or_else(|| url_object_id(url))
        .unwrap_or_else(|| "asset".to_string());
    if has_extension(&name) {
        return name;
    }
    let extension = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(extension_for_content_type);
    match extension {
        Some(extension) => format!("{name}.{extension}"),
        None => name,
    }
}

fn has_extension(name: &str) -> bool {
    matches!(name.rfind('.'), Some(index) if index > 0 && index < name.len() - 1)
}

/// Parse the filename out of a `Content-Disposition` header, preferring the
/// RFC 5987 `filename*` form over the plain `filename` fallback.
fn content_disposition_filename(value: &str) -> Option<String> {
    let mut plain = None;
    for part in value.split(';') {
        let part = part.trim();
        let lower = part.to_ascii_lowercase();
        if let Some(rest) = lower
            .strip_prefix("filename*=")
            .map(|_| &part["filename*=".len()..])
        {
            let encoded = rest.split_once("''").map_or(rest, |(_, encoded)| encoded);
            let decoded = percent_decode(encoded.trim_matches('"'));
            if !decoded.is_empty() {
                return Some(decoded);
            }
        } else if let Some(rest) = lower
            .strip_prefix("filename=")
            .map(|_| &part["filename=".len()..])
        {
            let name = rest.trim_matches('"').to_string();
            if !name.is_empty() {
                plain = Some(name);
            }
        }
    }
    plain
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).ok();
            if let Some(byte) = hex.and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                decoded.push(byte);
                index += 3;
                continue;
            }
        }
        decoded.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

/// The last path segment of the storage object, percent-decoded: Firebase
/// URLs encode the object path as one segment (`users%2F<uid>%2F<id>`), so
/// decoding first yields the trailing content id.
fn url_object_id(url: &str) -> Option<String> {
    let path = url.split(['?', '#']).next()?;
    let decoded = percent_decode(path);
    let segment = decoded.rsplit('/').next()?.trim();
    if segment.is_empty() {
        return None;
    }
    Some(segment.to_string())
}

fn extension_for_content_type(content_type: &str) -> Option<&'static str> {
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match mime.as_str() {
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "image/svg+xml" => Some("svg"),
        "image/heic" => Some("heic"),
        "video/mp4" => Some("mp4"),
        "video/quicktime" => Some("mov"),
        "video/webm" => Some("webm"),
        "audio/mp4" | "audio/x-m4a" => Some("m4a"),
        "audio/mpeg" => Some("mp3"),
        "audio/wav" | "audio/x-wav" => Some("wav"),
        "application/pdf" => Some("pdf"),
        "text/plain" => Some("txt"),
        "application/json" => Some("json"),
        "application/zip" => Some("zip"),
        _ => None,
    }
}

/// Windows reserved device names (case-insensitive, extension-less); mirrors
/// the frozen list in `packages/core/src/markdown/slug.ts`.
fn is_windows_reserved(stem: &str) -> bool {
    matches!(
        stem,
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

const MAX_STEM_CHARS: usize = 60;
const MAX_EXTENSION_CHARS: usize = 12;

/// Rust mirror of `assetFileName` in `packages/core/src/graph/asset-names.ts`
/// (minus NFC normalization, which needs no dependency for the ASCII names
/// Firebase serves): slugged lowercase stem, inner dots to dashes, extension
/// kept but reduced to short lowercase alphanumerics.
pub fn sanitize_asset_file_name(original: &str) -> String {
    let trimmed = original.trim();
    let (stem, extension) = match trimmed.rfind('.') {
        Some(index) if index > 0 && index < trimmed.len() - 1 => (
            &trimmed[..index],
            trimmed[index + 1..]
                .to_lowercase()
                .chars()
                .filter(char::is_ascii_alphanumeric)
                .take(MAX_EXTENSION_CHARS)
                .collect::<String>(),
        ),
        _ => (trimmed, String::new()),
    };

    let mut slug = String::new();
    let mut pending_separator = false;
    for ch in stem.replace('.', "-").to_lowercase().chars() {
        if ch.is_alphanumeric() {
            if pending_separator && !slug.is_empty() {
                slug.push('-');
            }
            pending_separator = false;
            slug.push(ch);
        } else if ch.is_whitespace() || ch == '-' || ch == '_' {
            pending_separator = true;
        }
    }
    let mut slug: String = slug.chars().take(MAX_STEM_CHARS).collect();
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        slug = "untitled".to_string();
    }
    if is_windows_reserved(&slug) {
        slug.push_str("-note");
    }
    if extension.is_empty() {
        slug
    } else {
        format!("{slug}.{extension}")
    }
}

/// Decide the on-disk name a fetched asset will persist under, *without*
/// claiming it: probing here (instead of `persist_unique`) lets the import
/// rewrite markdown and run its collision checks before any graph write.
/// A candidate already holding identical bytes is reused instead of written,
/// so re-importing the same export does not duplicate every attachment.
pub struct PlannedAssetName {
    pub name: String,
    /// True when `assets/<name>` already holds these exact bytes.
    pub reuse: bool,
}

pub fn plan_asset_name(
    assets_dir: &Path,
    desired: &str,
    staged: &Path,
    taken: &std::collections::HashSet<String>,
) -> AppResult<PlannedAssetName> {
    let (stem, extension) = match desired.rfind('.') {
        Some(index) if index > 0 => desired.split_at(index),
        _ => (desired, ""),
    };
    let mut attempt = 0u64;
    loop {
        attempt += 1;
        let candidate = if attempt == 1 {
            desired.to_string()
        } else {
            format!("{stem}-{attempt}{extension}")
        };
        if taken.contains(&candidate) {
            continue;
        }
        let target = assets_dir.join(&candidate);
        if !target.exists() && !file_occupied(&target) {
            return Ok(PlannedAssetName {
                name: candidate,
                reuse: false,
            });
        }
        if target.is_file() && same_file_bytes(&target, staged)? {
            return Ok(PlannedAssetName {
                name: candidate,
                reuse: true,
            });
        }
    }
}

/// Whether two files hold identical bytes (length check first, so comparing
/// large attachments is cheap in the common differing case).
pub fn same_file_bytes(existing: &Path, staged: &Path) -> AppResult<bool> {
    let existing_meta = std::fs::metadata(existing)?;
    let staged_meta = std::fs::metadata(staged)?;
    if existing_meta.len() != staged_meta.len() {
        return Ok(false);
    }
    Ok(std::fs::read(existing)? == std::fs::read(staged)?)
}

/// Persist a staged download at its planned name. The plan already verified
/// the name was free; `persist_noclobber` keeps a concurrent claim from
/// silently clobbering; losing that race is an error, not a rename.
pub fn persist_planned(fetched: FetchedAsset, assets_dir: &Path, name: &str) -> AppResult<()> {
    std::fs::create_dir_all(assets_dir)?;
    fetched
        .file
        .persist_noclobber(assets_dir.join(name))
        .map_err(|err| AppError::io(err.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::fs;
    use tempfile::tempdir;

    const PREFIXES: &[&str] = &["https://firebasestorage.googleapis.com/"];

    #[test]
    fn scan_finds_escaped_urls_in_link_destinations() {
        let markdown = "![](https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media\\&token=t)\nplain text\n[memo.m4a](https://firebasestorage.googleapis.com/v0/b/x/o/b?alt=media\\&token=u)";
        let spans = scan_remote_spans(markdown, PREFIXES);
        assert_eq!(spans.len(), 2);
        assert_eq!(
            spans[0].url,
            "https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media&token=t"
        );
        assert_eq!(
            &markdown[spans[0].start..spans[0].end],
            "https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media\\&token=t"
        );
        assert_eq!(
            spans[1].url,
            "https://firebasestorage.googleapis.com/v0/b/x/o/b?alt=media&token=u"
        );
    }

    #[test]
    fn scan_ignores_other_hosts() {
        let markdown = "[a](https://example.com/file.png)";
        assert!(scan_remote_spans(markdown, PREFIXES).is_empty());
    }

    #[test]
    fn scan_stops_at_terminators() {
        let markdown = "see https://firebasestorage.googleapis.com/v0/o/a?alt=media end";
        let spans = scan_remote_spans(markdown, PREFIXES);
        assert_eq!(spans.len(), 1);
        assert_eq!(
            spans[0].url,
            "https://firebasestorage.googleapis.com/v0/o/a?alt=media"
        );
    }

    #[test]
    fn rewrite_replaces_only_resolved_urls() {
        let markdown = "![](https://firebasestorage.googleapis.com/o/a?alt=media\\&token=t) and [f](https://firebasestorage.googleapis.com/o/b?alt=media\\&token=u)";
        let replacements = HashMap::from([(
            "https://firebasestorage.googleapis.com/o/a?alt=media&token=t".to_string(),
            "assets/photo.webp".to_string(),
        )]);
        assert_eq!(
            rewrite_markdown(markdown, PREFIXES, &replacements),
            "![](assets/photo.webp) and [f](https://firebasestorage.googleapis.com/o/b?alt=media\\&token=u)"
        );
    }

    #[test]
    fn scan_and_rewrite_support_all_v1_asset_hosts_in_source_order() {
        let reflect_user = "https://reflect-assets.app/v1/users/user/asset?key=k1";
        let reflect_graph = "https://reflect-assets.app/v1/users/user/graph/asset?key=k2";
        let firebase =
            "https://firebasestorage.googleapis.com/v0/b/bucket/o/asset?alt=media&token=t";
        let markdown = format!("![]({reflect_user})\n\n![]({firebase})\n\n![]({reflect_graph})\n");

        let spans = scan_remote_spans(&markdown, V1_ASSET_URL_PREFIXES);

        assert_eq!(
            spans
                .iter()
                .map(|span| span.url.as_str())
                .collect::<Vec<_>>(),
            [reflect_user, firebase, reflect_graph]
        );
        let replacements = HashMap::from([
            (
                reflect_user.to_string(),
                "assets/reflect-user.png".to_string(),
            ),
            (
                reflect_graph.to_string(),
                "assets/reflect-graph.png".to_string(),
            ),
            (firebase.to_string(), "assets/firebase.png".to_string()),
        ]);
        assert_eq!(
            rewrite_markdown(&markdown, V1_ASSET_URL_PREFIXES, &replacements),
            "![](assets/reflect-user.png)\n\n![](assets/firebase.png)\n\n![](assets/reflect-graph.png)\n"
        );
    }

    #[test]
    fn rewrite_asset_paths_matches_whole_destinations_only() {
        let markdown = "![](assets/pic.png) and [f](assets/pic.png.bak) and see assets/pic.png\nfoo-assets/pic.png stays\n";
        let replacements =
            HashMap::from([("assets/pic.png".to_string(), "assets/pic-2.png".to_string())]);
        assert_eq!(
            rewrite_asset_paths(markdown, &replacements),
            "![](assets/pic-2.png) and [f](assets/pic.png.bak) and see assets/pic-2.png\nfoo-assets/pic.png stays\n"
        );
    }

    #[test]
    fn content_disposition_prefers_rfc5987() {
        assert_eq!(
            content_disposition_filename(
                "inline; filename*=UTF-8''caf%C3%A9%20menu.pdf; filename=\"fallback.pdf\""
            ),
            Some("café menu.pdf".to_string())
        );
        assert_eq!(
            content_disposition_filename("inline; filename=\"photo.webp\""),
            Some("photo.webp".to_string())
        );
        assert_eq!(content_disposition_filename("inline"), None);
    }

    #[test]
    fn object_id_decodes_the_firebase_path() {
        assert_eq!(
            url_object_id(
                "https://firebasestorage.googleapis.com/v0/b/x/o/users%2Fabc%2Fd8fbbe?alt=media"
            ),
            Some("d8fbbe".to_string())
        );
    }

    #[test]
    fn sanitize_mirrors_the_typescript_rules() {
        assert_eq!(
            sanitize_asset_file_name("Q3 Report (final).PDF"),
            "q3-report-final.pdf"
        );
        assert_eq!(sanitize_asset_file_name("archive.tar.gz"), "archive-tar.gz");
        assert_eq!(sanitize_asset_file_name(".env"), "env");
        assert_eq!(sanitize_asset_file_name("???"), "untitled");
        assert_eq!(sanitize_asset_file_name("con.pdf"), "con-note.pdf");
        assert_eq!(
            sanitize_asset_file_name("日本語 メモ.png"),
            "日本語-メモ.png"
        );
    }

    #[test]
    fn plan_reuses_identical_bytes_and_probes_conflicts() {
        let dir = tempdir().unwrap();
        let assets = dir.path().join("assets");
        fs::create_dir_all(&assets).unwrap();
        fs::write(assets.join("photo.webp"), b"same").unwrap();
        fs::write(dir.path().join("staged"), b"same").unwrap();
        fs::write(dir.path().join("other"), b"different").unwrap();

        let planned = plan_asset_name(
            &assets,
            "photo.webp",
            &dir.path().join("staged"),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(planned.name, "photo.webp");
        assert!(planned.reuse);

        let planned = plan_asset_name(
            &assets,
            "photo.webp",
            &dir.path().join("other"),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(planned.name, "photo-2.webp");
        assert!(!planned.reuse);

        let taken = HashSet::from(["photo-2.webp".to_string()]);
        let planned =
            plan_asset_name(&assets, "photo.webp", &dir.path().join("other"), &taken).unwrap();
        assert_eq!(planned.name, "photo-3.webp");
        assert!(!planned.reuse);
    }

    #[test]
    fn plan_names_any_number_of_same_named_assets() {
        let dir = tempdir().unwrap();
        let assets = dir.path().join("assets");
        fs::create_dir_all(&assets).unwrap();
        fs::write(assets.join("image.png"), b"existing").unwrap();
        fs::write(dir.path().join("staged"), b"new").unwrap();

        let mut taken = HashSet::new();
        for attempt in 2..=1500 {
            let planned =
                plan_asset_name(&assets, "image.png", &dir.path().join("staged"), &taken).unwrap();
            assert_eq!(planned.name, format!("image-{attempt}.png"));
            assert!(!planned.reuse);
            taken.insert(planned.name);
        }
    }
}
