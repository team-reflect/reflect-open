//! Reflect Classic export import.
//!
//! Reflect Classic exports the same markdown graph layout Reflect Open reads:
//! `daily/`, `notes/`, optional `assets/`, plus ignorable local metadata. The
//! import copies the files of the zip, or of the folder it was unzipped into,
//! into the active graph; it is not a content migration. One addition:
//! attachments the notes link straight to Firebase Storage or Reflect's asset
//! CDN are downloaded into `assets/` and the links rewritten (see
//! [`super::import_assets`]).
//!
//! The flow is three phases so nothing lands in the graph until everything is
//! in hand: [`prepare_import`] (read + validate, no writes), the async
//! [`PreparedImport::download_assets`] (network, staging writes only), then
//! [`finalize_import`] (rewrite, atomic writes).
//!
//! An attachment that cannot be downloaded leaves its note with the remote
//! link. Importing the same export again rewrites that link in the existing
//! note.
//!
//! Existing graph files never make an import fail, and are never replaced:
//! identical files are skipped, a conflicting note lands under a `-2`-style
//! suffixed name (note links resolve by title, so the filename is free to
//! move), a conflicting daily note has the imported entry's body appended
//! (one day, one note; the merge is idempotent across re-imports), and a
//! conflicting asset lands suffixed with the imported notes' literal
//! `assets/…` links rewritten to follow it. Every real import hits at least
//! one conflict: a fresh graph seeds `notes/how-to-use-reflect.md`, which
//! Reflect Classic exports also carry.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::ffi::OsString;
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use reflect_graph_paths::{to_slash, to_slash_lossy};

use reflect_types::{
    AppError, AppResult, GraphImportSummary, MissingAssetsSummary, NoteMissingAssets,
};
use reflect_utils::sha256_hex;
use walkdir::WalkDir;

use super::import_assets::{self, DownloadOutcome, ImportedAssets, OnDownloadProgress};
use super::io::{atomic_write_bytes, file_occupied};
use super::resolve::resolve;

/// Cooperative cancellation for the single running import. `begin` claims the
/// one import slot and rearms the flag; `cancel` trips it. Downloads stop
/// promptly and the import aborts *before any graph write*, so cancellation
/// never leaves a half-imported graph.
#[derive(Default)]
pub struct ImportCancel {
    cancelled: Arc<AtomicBool>,
    running: AtomicBool,
}

impl ImportCancel {
    /// Claim the import slot and rearm the cancel flag. Errors when an
    /// import is already running: a second import beginning would clear a
    /// cancel meant for the first, and concurrent imports are not
    /// serialized anywhere else.
    pub fn begin(&self) -> AppResult<ImportRunGuard<'_>> {
        if self
            .running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err(AppError::io("an import is already running"));
        }
        self.cancelled.store(false, Ordering::SeqCst);
        Ok(ImportRunGuard(self))
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    pub fn flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.cancelled)
    }

    /// Error out if cancellation was requested (checked between phases).
    pub fn ensure_active(&self) -> AppResult<()> {
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(AppError::io("import cancelled"));
        }
        Ok(())
    }
}

/// Releases the import slot when the import command returns (any path).
pub struct ImportRunGuard<'a>(&'a ImportCancel);

impl Drop for ImportRunGuard<'_> {
    fn drop(&mut self) {
        self.0.running.store(false, Ordering::SeqCst);
    }
}

struct ImportEntry {
    relative: String,
    bytes: Vec<u8>,
}

/// The remote attachments some notes link, to download before anything is
/// written.
pub struct RemoteAssets {
    staging: PathBuf,
    /// Unique URLs across the notes, in first-seen order (which also fixes
    /// collision-suffix assignment).
    urls: Vec<String>,
    prefixes: Vec<String>,
}

impl RemoteAssets {
    fn linked_from<'a>(
        root: &Path,
        notes: impl IntoIterator<Item = &'a str>,
        prefixes: &[&str],
    ) -> AppResult<Self> {
        let mut seen = HashSet::new();
        let mut urls = Vec::new();
        for text in notes {
            for span in import_assets::scan_remote_spans(text, prefixes) {
                if seen.insert(span.url.clone()) {
                    urls.push(span.url);
                }
            }
        }
        Ok(Self {
            staging: crate::io::staging_dir(root)?,
            urls,
            prefixes: prefixes
                .iter()
                .map(|prefix| (*prefix).to_string())
                .collect(),
        })
    }

    /// Download every attachment into the graph's staging directory.
    /// An attachment that cannot be fetched comes back as
    /// [`DownloadOutcome::Unavailable`]; downloads failing across the board
    /// abort (nothing has been written to the graph yet).
    /// `cancelled` stops the downloads; `on_progress` hears how they stand.
    pub async fn download(
        &self,
        user_agent: &str,
        cancelled: Arc<AtomicBool>,
        on_progress: OnDownloadProgress,
    ) -> AppResult<HashMap<String, DownloadOutcome>> {
        import_assets::download_remote_assets(
            &self.staging,
            self.urls.clone(),
            user_agent,
            cancelled,
            on_progress,
        )
        .await
    }

    /// How many attachments there are (the download total).
    pub fn count(&self) -> usize {
        self.urls.len()
    }

    /// Store the downloads under `assets/`, except under a name in `taken`.
    fn store(
        self,
        root: &Path,
        mut outcomes: HashMap<String, DownloadOutcome>,
        mut taken: HashSet<String>,
    ) -> AppResult<StoredAssets> {
        let assets_dir = root.join("assets");
        let mut imported_assets = ImportedAssets::load(root);
        let mut stored = StoredAssets {
            prefixes: self.prefixes,
            replacements: HashMap::new(),
            downloaded: 0,
            changed_paths: Vec::new(),
        };
        let mut planned: Vec<(import_assets::FetchedAsset, import_assets::PlannedAssetName)> =
            Vec::new();
        for url in self.urls {
            let path = match outcomes.remove(&url) {
                Some(DownloadOutcome::Fetched(fetched)) => {
                    if let Some(name) = planned_duplicate(&planned, &fetched)? {
                        format!("assets/{name}")
                    } else {
                        let plan = import_assets::plan_asset_name(
                            &assets_dir,
                            &fetched.desired_name,
                            fetched.file.as_ref(),
                            &taken,
                        )?;
                        taken.insert(plan.name.clone());
                        let path = format!("assets/{}", plan.name);
                        planned.push((fetched, plan));
                        path
                    }
                }
                Some(DownloadOutcome::Unavailable) => {
                    let Some(path) = imported_assets.local_path(root, &url) else {
                        continue;
                    };
                    path
                }
                None => continue,
            };
            stored.downloaded += 1;
            stored.replacements.insert(url, path);
        }
        for (fetched, plan) in planned {
            if plan.reuse {
                continue;
            }
            import_assets::persist_planned(fetched, &assets_dir, &plan.name)?;
            stored.changed_paths.push(format!("assets/{}", plan.name));
        }
        if !stored.replacements.is_empty()
            && let Err(err) = imported_assets.record(root, &stored.replacements)
        {
            tracing::warn!(?err, "could not record the imported attachments");
        }
        Ok(stored)
    }
}

/// Where the remote attachments ended up.
struct StoredAssets {
    prefixes: Vec<String>,
    /// Remote URL → local `assets/…` path.
    replacements: HashMap<String, String>,
    downloaded: usize,
    changed_paths: Vec<String>,
}

impl StoredAssets {
    fn localize(&self, text: &str) -> String {
        import_assets::rewrite_markdown(text, &self.prefixes, &self.replacements)
    }

    /// The attachments `text` still links remotely.
    fn missing_from(&self, text: &str) -> Vec<String> {
        import_assets::scan_remote_spans(text, &self.prefixes)
            .into_iter()
            .map(|span| sha256_hex(span.url.as_bytes()))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }
}

/// Notes with missing attachments, most missing attachments first.
fn list_missing(mut notes: Vec<NoteMissingAssets>) -> Vec<NoteMissingAssets> {
    notes.retain(|note| !note.assets.is_empty());
    notes.sort_by(|left, right| {
        (right.assets.len(), &left.path).cmp(&(left.assets.len(), &right.path))
    });
    notes
}

/// A validated export, read from disk but not yet written anywhere.
pub struct PreparedImport {
    entries: Vec<ImportEntry>,
    pub assets: RemoteAssets,
}

/// Read and validate a user-selected Reflect Classic export (the zip, or a
/// folder holding its unzipped files) against `root`, without writing anything.
pub fn prepare_import(root: &Path, export_path: &Path) -> AppResult<PreparedImport> {
    prepare_import_from(root, export_path, import_assets::V1_ASSET_URL_PREFIXES)
}

/// [`prepare_import`] with the remote-asset URL prefixes injectable, so
/// tests can point it at a local server.
fn prepare_import_from(
    root: &Path,
    export_path: &Path,
    prefixes: &[&str],
) -> AppResult<PreparedImport> {
    let entries = dedupe_entries(if export_path.is_dir() {
        read_folder_entries(export_path)?
    } else {
        read_zip_entries(export_path)?
    })?;
    ensure_has_notes(&entries)?;
    let notes = entries
        .iter()
        .filter(|entry| is_note_markdown(&entry.relative))
        .filter_map(|entry| std::str::from_utf8(&entry.bytes).ok());
    let assets = RemoteAssets::linked_from(root, notes, prefixes)?;
    Ok(PreparedImport { entries, assets })
}

/// Notes of the graph that an import left with missing attachments.
pub struct PreparedMissingAssets {
    paths: Vec<String>,
    pub assets: RemoteAssets,
}

/// Read the attachments the notes at `paths` still link remotely, without
/// writing anything.
pub fn prepare_missing_assets(root: &Path, paths: Vec<String>) -> AppResult<PreparedMissingAssets> {
    prepare_missing_assets_from(root, paths, import_assets::V1_ASSET_URL_PREFIXES)
}

/// [`prepare_missing_assets`] with the prefixes injectable, as
/// [`prepare_import_from`].
fn prepare_missing_assets_from(
    root: &Path,
    paths: Vec<String>,
    prefixes: &[&str],
) -> AppResult<PreparedMissingAssets> {
    let mut texts = Vec::new();
    for path in &paths {
        texts.extend(read_note(root, path)?);
    }
    let assets = RemoteAssets::linked_from(root, texts.iter().map(String::as_str), prefixes)?;
    Ok(PreparedMissingAssets { paths, assets })
}

/// The note's text, or `None` when there is none to scan for links: the note
/// was deleted, or it is not UTF-8.
fn read_note(root: &Path, path: &str) -> AppResult<Option<String>> {
    match fs::read_to_string(resolve(root, path)?) {
        Ok(text) => Ok(Some(text)),
        Err(err) if matches!(err.kind(), ErrorKind::NotFound | ErrorKind::InvalidData) => Ok(None),
        Err(err) => Err(err.into()),
    }
}

/// Store the downloads and point the notes' links at them. Only the links
/// change: the user may have edited the notes since the import. `on_progress`
/// receives `(processed, total)` per note.
pub fn finalize_missing_assets(
    root: &Path,
    prepared: PreparedMissingAssets,
    outcomes: HashMap<String, DownloadOutcome>,
    mut on_progress: impl FnMut(usize, usize),
) -> AppResult<MissingAssetsSummary> {
    let PreparedMissingAssets { paths, assets } = prepared;
    let mut stored = assets.store(root, outcomes, HashSet::new())?;
    let mut changed_paths = std::mem::take(&mut stored.changed_paths);
    let total = paths.len();
    let mut notes = Vec::new();
    let mut notes_not_found = Vec::new();
    for (index, path) in paths.into_iter().enumerate() {
        if let Some(text) = read_note(root, &path)? {
            let localized = stored.localize(&text);
            if localized != text {
                atomic_write_bytes(root, &resolve(root, &path)?, localized.as_bytes())?;
                super::own_writes::record(root, &path, localized.as_bytes());
                changed_paths.push(path.clone());
            }
            notes.push(NoteMissingAssets {
                assets: stored.missing_from(&localized),
                path,
            });
        } else {
            notes_not_found.push(path);
        }
        on_progress(index + 1, total);
    }
    Ok(MissingAssetsSummary {
        downloaded_assets: stored.downloaded,
        notes_missing_assets: list_missing(notes),
        notes_not_found,
        changed_paths,
    })
}

/// Two distinct URLs can serve the same attachment (Reflect Classic stored one
/// upload per link). When a download matches an already-planned asset's name and bytes,
/// both links share that one file instead of persisting a `-2` duplicate.
fn planned_duplicate(
    planned: &[(import_assets::FetchedAsset, import_assets::PlannedAssetName)],
    fetched: &import_assets::FetchedAsset,
) -> AppResult<Option<String>> {
    for (prior, plan) in planned {
        if prior.desired_name == fetched.desired_name
            && import_assets::same_file_bytes(prior.file.as_ref(), fetched.file.as_ref())?
        {
            return Ok(Some(plan.name.clone()));
        }
    }
    Ok(None)
}

fn ensure_has_notes(entries: &[ImportEntry]) -> AppResult<()> {
    if !entries
        .iter()
        .any(|entry| is_note_markdown(&entry.relative))
    {
        return Err(AppError::not_found(
            "That doesn't look like a Reflect Classic export. It has no notes in daily/ or notes/.",
        ));
    }
    Ok(())
}

/// Localize the downloaded attachments, write the export's assets (renaming
/// conflicting ones), rewrite the notes' links (renamed `assets/…` paths and
/// downloaded remote URLs), then write the notes, with the conflict policy of
/// the module doc. A filesystem alias (case-insensitive APFS folds `füße.md`
/// and `füsse.md` to one path) counts as a conflict. `on_progress` receives
/// `(processed, total)` per export file for the writing stage.
pub fn finalize_import(
    root: &Path,
    prepared: PreparedImport,
    outcomes: HashMap<String, DownloadOutcome>,
    mut on_progress: impl FnMut(usize, usize),
) -> AppResult<GraphImportSummary> {
    let PreparedImport {
        mut entries,
        assets,
    } = prepared;

    // Downloads must not take asset names the export itself will write.
    let taken = entries
        .iter()
        .filter_map(|entry| entry.relative.strip_prefix("assets/"))
        .filter(|name| !name.is_empty() && !name.contains('/'))
        .map(str::to_string)
        .collect::<HashSet<_>>();
    let mut stored = assets.store(root, outcomes, taken)?;
    let mut changed_paths = std::mem::take(&mut stored.changed_paths);

    let mut imported_files = 0;
    let mut skipped_files = 0;
    let mut renamed_files = 0;
    let mut merged_files = 0;
    let claimed = entries
        .iter()
        .map(|entry| entry.relative.clone())
        .collect::<HashSet<_>>();
    let mut names = DirNames::default();
    let total = entries.len();
    let mut processed = 0;

    // Non-note files first: assets a note links must exist, and be named,
    // before the note is rewritten and written.
    let mut path_replacements = HashMap::new();
    for entry in &entries {
        if is_note_markdown(&entry.relative) {
            continue;
        }
        match plan_other_entry(root, entry, &claimed)? {
            EntryPlan::SkipIdentical { relative } => {
                skipped_files += 1;
                record_asset_rename(&mut path_replacements, entry, &relative);
            }
            EntryPlan::Write { relative, renamed } => {
                let target = resolve(root, &relative)?;
                atomic_write_bytes(root, &target, &entry.bytes)?;
                names.record(&target);
                imported_files += 1;
                if renamed {
                    renamed_files += 1;
                }
                record_asset_rename(&mut path_replacements, entry, &relative);
                changed_paths.push(relative);
            }
        }
        processed += 1;
        on_progress(processed, total);
    }

    if !stored.replacements.is_empty() || !path_replacements.is_empty() {
        for entry in &mut entries {
            if !is_note_markdown(&entry.relative) {
                continue;
            }
            let Ok(text) = std::str::from_utf8(&entry.bytes) else {
                continue;
            };
            // Zip-borne `assets/…` links first: the remote rewrite splices in
            // downloaded assets' final names, which must not be re-mapped.
            let rewritten = import_assets::rewrite_asset_paths(text, &path_replacements);
            let rewritten = stored.localize(&rewritten);
            if rewritten != text {
                entry.bytes = rewritten.into_bytes();
            }
        }
    }

    let mut notes = Vec::new();
    for entry in &entries {
        if !is_note_markdown(&entry.relative) {
            continue;
        }
        let path = match plan_note_entry(root, entry, &mut names, &claimed, &stored)? {
            NotePlan::SkipIdentical { relative } => {
                skipped_files += 1;
                relative
            }
            NotePlan::Write { relative, renamed } => {
                let target = resolve(root, &relative)?;
                atomic_write_bytes(root, &target, &entry.bytes)?;
                super::own_writes::record(root, &relative, &entry.bytes);
                names.record(&target);
                imported_files += 1;
                if renamed {
                    renamed_files += 1;
                }
                changed_paths.push(relative.clone());
                relative
            }
            NotePlan::Relink {
                relative,
                localized,
            } => {
                let target = resolve(root, &relative)?;
                atomic_write_bytes(root, &target, &localized)?;
                super::own_writes::record(root, &relative, &localized);
                imported_files += 1;
                changed_paths.push(relative.clone());
                relative
            }
            NotePlan::Merge { merged } => {
                let target = resolve(root, &entry.relative)?;
                atomic_write_bytes(root, &target, &merged)?;
                super::own_writes::record(root, &entry.relative, &merged);
                merged_files += 1;
                changed_paths.push(entry.relative.clone());
                entry.relative.clone()
            }
        };
        // What the graph holds decides, not the export: an earlier import may
        // have downloaded an attachment that failed this time.
        if let Some(text) = read_note(root, &path)? {
            notes.push(NoteMissingAssets {
                assets: stored.missing_from(&text),
                path,
            });
        }
        processed += 1;
        on_progress(processed, total);
    }

    let notes_missing_assets = list_missing(notes);
    let failed_asset_downloads = notes_missing_assets
        .iter()
        .flat_map(|note| &note.assets)
        .collect::<HashSet<_>>()
        .len();

    Ok(GraphImportSummary {
        imported_files,
        skipped_files,
        downloaded_assets: stored.downloaded,
        failed_asset_downloads,
        notes_missing_assets,
        renamed_files,
        merged_files,
        changed_paths,
    })
}

fn dedupe_entries(entries: Vec<ImportEntry>) -> AppResult<Vec<ImportEntry>> {
    let mut positions = HashMap::<String, usize>::new();
    let mut unique = Vec::<ImportEntry>::new();
    for entry in entries {
        if let Some(existing) = positions.get(&entry.relative) {
            if unique[*existing].bytes != entry.bytes {
                return Err(AppError::io(format!(
                    "the export contains conflicting entries for {}",
                    entry.relative
                )));
            }
            continue;
        }
        positions.insert(entry.relative.clone(), unique.len());
        unique.push(entry);
    }
    Ok(unique)
}

enum EntryPlan {
    /// Write the entry at `relative`: its own name, or a suffixed one when
    /// a differing existing file (genuine, filesystem-aliased, or an evicted
    /// iCloud placeholder whose content is unknowable) holds its name.
    Write { relative: String, renamed: bool },
    /// The entry's bytes are already in the graph at `relative`, which is a
    /// suffixed name when an earlier import renamed it; leave the file untouched.
    SkipIdentical { relative: String },
}

/// Remember an asset stored under another name than the export's, so the
/// imported notes' links can follow it.
fn record_asset_rename(renames: &mut HashMap<String, String>, entry: &ImportEntry, relative: &str) {
    if entry.relative.starts_with("assets/") && relative != entry.relative {
        renames.insert(entry.relative.clone(), relative.to_string());
    }
}

enum NotePlan {
    /// As [`EntryPlan::Write`].
    Write { relative: String, renamed: bool },
    /// As [`EntryPlan::SkipIdentical`], including a daily entry whose body
    /// an earlier import already merged into the existing daily note.
    SkipIdentical { relative: String },
    /// A daily note for this day already exists with different content:
    /// write `merged` (the existing note, its attachment links localized, plus
    /// the imported body) in place.
    Merge { merged: Vec<u8> },
    /// The note at `relative` is this entry from an earlier import, which left
    /// links remote that are local now: write `localized` in place.
    Relink {
        relative: String,
        localized: Vec<u8>,
    },
}

/// Directory listings cached per parent, to tell a true same-name file from
/// a filesystem alias: on case-insensitive volumes `Path::exists` also
/// matches names that differ only by case folding (macOS APFS folds `ß` to
/// `ss`, so `füße.md` and `füsse.md` are one path), which Reflect treats as
/// distinct notes. Listings are cached lazily per directory; writes must be
/// recorded via [`DirNames::record`] to keep a loaded listing current.
#[derive(Default)]
struct DirNames(HashMap<PathBuf, HashSet<OsString>>);

impl DirNames {
    /// Does `target`'s parent directory contain an entry with exactly this
    /// name (byte-for-byte, not just filesystem-equal)?
    fn contains(&mut self, target: &Path) -> AppResult<bool> {
        let (Some(parent), Some(name)) = (target.parent(), target.file_name()) else {
            return Ok(false);
        };
        if let Some(names) = self.0.get(parent) {
            return Ok(names.contains(name));
        }
        let mut names = HashSet::new();
        if parent.is_dir() {
            for entry in fs::read_dir(parent)? {
                names.insert(entry?.file_name());
            }
        }
        let found = names.contains(name);
        self.0.insert(parent.to_path_buf(), names);
        Ok(found)
    }

    fn record(&mut self, target: &Path) {
        let (Some(parent), Some(name)) = (target.parent(), target.file_name()) else {
            return;
        };
        if let Some(names) = self.0.get_mut(parent) {
            names.insert(name.to_os_string());
        }
    }
}

/// Far beyond any real graph's same-name population; hitting it means the
/// probe is lying, and failing loud beats spinning.
const MAX_RENAME_PROBES: usize = 1000;

/// Decide what writing a non-note `entry` should do given the current disk
/// state: its own name when free, skip when identical, a suffixed name when
/// a differing file holds it. `claimed` holds every relative path the import
/// will write under its own name, so a rename never takes a name a later
/// entry owns.
fn plan_other_entry(
    root: &Path,
    entry: &ImportEntry,
    claimed: &HashSet<String>,
) -> AppResult<EntryPlan> {
    let target = resolve(root, &entry.relative)?;
    if !target.exists() && !file_occupied(&target) {
        return Ok(EntryPlan::Write {
            relative: entry.relative.clone(),
            renamed: false,
        });
    }
    if target.is_file() && fs::read(&target)? == entry.bytes {
        return Ok(EntryPlan::SkipIdentical {
            relative: entry.relative.clone(),
        });
    }
    let suffixed = probe_suffixes(root, entry, claimed, |relative, existing| {
        (existing == entry.bytes).then(|| EntryPlan::SkipIdentical {
            relative: relative.to_string(),
        })
    })?;
    Ok(match suffixed {
        Suffixed::Existing(plan) => plan,
        Suffixed::Free(relative) => EntryPlan::Write {
            relative,
            renamed: true,
        },
    })
}

/// Decide what writing a note `entry` should do. Same policy as
/// [`plan_other_entry`], with one refinement: a *genuinely* same-named daily
/// note merges (one day, one note) instead of renaming: a suffixed filename
/// would fall out of the daily stream, whose dates parse from `YYYY-MM-DD.md`
/// names. A merely filesystem-aliased name is a distinct note and renames.
fn plan_note_entry(
    root: &Path,
    entry: &ImportEntry,
    names: &mut DirNames,
    claimed: &HashSet<String>,
    links: &StoredAssets,
) -> AppResult<NotePlan> {
    let target = resolve(root, &entry.relative)?;
    if !target.exists() && !file_occupied(&target) {
        return Ok(NotePlan::Write {
            relative: entry.relative.clone(),
            renamed: false,
        });
    }
    if target.is_file() {
        let existing = fs::read(&target)?;
        if let Some(plan) = links.plan_existing(&entry.relative, &existing, &entry.bytes) {
            return Ok(plan);
        }
        if is_daily_note(&entry.relative)
            && names.contains(&target)?
            && let Some(plan) = plan_daily_merge(&entry.relative, &existing, &entry.bytes, links)
        {
            return Ok(plan);
        }
    }
    let suffixed = probe_suffixes(root, entry, claimed, |relative, existing| {
        links.plan_existing(relative, existing, &entry.bytes)
    })?;
    Ok(match suffixed {
        Suffixed::Existing(plan) => plan,
        Suffixed::Free(relative) => NotePlan::Write {
            relative,
            renamed: true,
        },
    })
}

impl StoredAssets {
    /// The plan for `imported` when the existing note at `relative` is the same
    /// note, apart from links that an earlier import left remote.
    fn plan_existing(&self, relative: &str, existing: &[u8], imported: &[u8]) -> Option<NotePlan> {
        if existing == imported {
            return Some(NotePlan::SkipIdentical {
                relative: relative.to_string(),
            });
        }
        let existing = std::str::from_utf8(existing).ok()?;
        let localized = self.localize(existing);
        (localized.as_bytes() == imported).then(|| relink_plan(relative, existing, localized))
    }
}

/// Keep an existing note, with any links that could now be localized.
fn relink_plan(relative: &str, existing: &str, localized: String) -> NotePlan {
    if localized == existing {
        return NotePlan::SkipIdentical {
            relative: relative.to_string(),
        };
    }
    NotePlan::Relink {
        relative: relative.to_string(),
        localized: localized.into_bytes(),
    }
}

/// What probing an entry's `-2`-style suffixed names found first.
enum Suffixed<P> {
    /// An existing copy of the entry, from an earlier import's rename.
    Existing(P),
    /// A free name.
    Free(String),
}

/// Probe `entry.relative`'s suffixed names. `plan_copy` receives each existing
/// file's path and bytes, and returns a plan when it is a copy of the entry.
fn probe_suffixes<P>(
    root: &Path,
    entry: &ImportEntry,
    claimed: &HashSet<String>,
    plan_copy: impl Fn(&str, &[u8]) -> Option<P>,
) -> AppResult<Suffixed<P>> {
    for suffix in 2..MAX_RENAME_PROBES {
        let candidate = suffixed_relative(&entry.relative, suffix);
        if claimed.contains(&candidate) {
            continue;
        }
        let candidate_target = resolve(root, &candidate)?;
        if candidate_target.exists() {
            if candidate_target.is_file()
                && let Some(plan) = plan_copy(&candidate, &fs::read(&candidate_target)?)
            {
                return Ok(Suffixed::Existing(plan));
            }
            continue;
        }
        if file_occupied(&candidate_target) {
            continue;
        }
        return Ok(Suffixed::Free(candidate));
    }
    Err(AppError::io(format!(
        "import could not find a collision-free name for {}",
        entry.relative
    )))
}

/// The merge (or skip) for a daily entry whose day already has a differing
/// note, or `None` when the contents don't merge cleanly (either side isn't
/// UTF-8) and the caller should fall back to a rename.
///
/// The appended body drops the imported entry's frontmatter (the existing
/// note keeps its identity) and its leading H1 (both apps render the day as
/// an H1 first line, so appending it verbatim would repeat the date heading
/// mid-note). An empty remainder, or one the existing note already contains
/// (a re-import after an earlier merge), only localizes the existing links, so
/// the merge is idempotent.
fn plan_daily_merge(
    relative: &str,
    existing: &[u8],
    imported: &[u8],
    links: &StoredAssets,
) -> Option<NotePlan> {
    let existing = std::str::from_utf8(existing).ok()?;
    let imported = std::str::from_utf8(imported).ok()?;
    let localized = links.localize(existing);
    let body = without_leading_h1(without_frontmatter(imported)).trim();
    if body.is_empty() || localized.contains(body) {
        return Some(relink_plan(relative, existing, localized));
    }
    let merged = format!("{}\n\n{}\n", localized.trim_end(), body);
    Some(NotePlan::Merge {
        merged: merged.into_bytes(),
    })
}

/// The text after a leading `---`-fenced frontmatter block, or all of it
/// when no complete fence opens the file.
fn without_frontmatter(text: &str) -> &str {
    let Some(rest) = text.strip_prefix("---\n") else {
        return text;
    };
    match rest.find("\n---\n") {
        Some(end) => &rest[end + "\n---\n".len()..],
        None => match rest.strip_suffix("\n---") {
            Some(_) => "",
            None => text,
        },
    }
}

/// The text after a leading H1 line (`# …` as the first non-empty line), or
/// all of it when the file opens with anything else.
fn without_leading_h1(text: &str) -> &str {
    let trimmed = text.trim_start_matches(['\n', '\r']);
    if !trimmed.starts_with("# ") {
        return text;
    }
    match trimmed.find('\n') {
        Some(end) => &trimmed[end + 1..],
        None => "",
    }
}

/// Is this relative path a daily note (`daily/YYYY-MM-DD.md`)? Mirrors the
/// frontend's `DAILY_PATH_RE`: only dated names are part of the daily
/// stream; anything else under `daily/` is an ordinary note.
fn is_daily_note(relative: &str) -> bool {
    let Some(stem) = relative
        .strip_prefix("daily/")
        .and_then(|name| name.strip_suffix(".md"))
    else {
        return false;
    };
    stem.len() == 10
        && stem.bytes().enumerate().all(|(index, byte)| match index {
            4 | 7 => byte == b'-',
            _ => byte.is_ascii_digit(),
        })
}

/// `notes/füße.md` + 2 → `notes/füße-2.md`: the `-2` collision suffix of the
/// frontend's `availableNotePath`.
fn suffixed_relative(relative: &str, suffix: usize) -> String {
    let (dir, name) = match relative.rsplit_once('/') {
        Some((dir, name)) => (Some(dir), name),
        None => (None, relative),
    };
    let renamed = match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => format!("{stem}-{suffix}.{extension}"),
        _ => format!("{name}-{suffix}"),
    };
    match dir {
        Some(dir) => format!("{dir}/{renamed}"),
        None => renamed,
    }
}

fn read_zip_entries(path: &Path) -> AppResult<Vec<ImportEntry>> {
    let file = fs::File::open(path).map_err(|err| {
        AppError::io(format!(
            "could not open Reflect Classic export {}: {err}",
            path.display()
        ))
    })?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|err| AppError::io(format!("could not read the zip: {err}")))?;

    let mut names = Vec::new();
    for index in 0..archive.len() {
        let file = archive
            .by_index(index)
            .map_err(|err| AppError::io(format!("could not read a zip entry: {err}")))?;
        if file.is_dir() {
            continue;
        }
        if let Some(name) = file.enclosed_name() {
            names.push(to_slash_lossy(&name));
        }
    }

    let prefix = wrapper_prefix(&names);
    let mut entries = Vec::new();
    for index in 0..archive.len() {
        let mut file = archive
            .by_index(index)
            .map_err(|err| AppError::io(format!("could not read a zip entry: {err}")))?;
        if file.is_dir() {
            continue;
        }
        let Some(name) = file.enclosed_name() else {
            continue;
        };
        let name = to_slash_lossy(&name);
        let Some(relative) = sanitized_relative(&name, prefix.as_deref()) else {
            continue;
        };
        let mut bytes = Vec::with_capacity(file.size() as usize);
        file.read_to_end(&mut bytes)
            .map_err(|err| AppError::io(format!("could not extract {relative}: {err}")))?;
        entries.push(ImportEntry { relative, bytes });
    }
    Ok(entries)
}

/// Read an unzipped export. A folder can hold anything, so only the export's
/// own directories are read, and symlinks are skipped: they can point outside
/// the folder. Paths go through the same checks as zip entries.
fn read_folder_entries(folder: &Path) -> AppResult<Vec<ImportEntry>> {
    let read_error = |path: &Path, err: &dyn std::fmt::Display| {
        AppError::io(format!("could not read {}: {err}", path.display()))
    };
    let mut names = Vec::new();
    for entry in fs::read_dir(folder).map_err(|err| read_error(folder, &err))? {
        let entry = entry.map_err(|err| read_error(folder, &err))?;
        let kind = entry
            .file_type()
            .map_err(|err| read_error(&entry.path(), &err))?;
        if kind.is_symlink() {
            continue;
        }
        names.push(entry.file_name().to_string_lossy().into_owned());
    }
    let export = match wrapper_prefix(&names) {
        Some(wrapper) => folder.join(wrapper),
        None => folder.to_path_buf(),
    };

    let mut entries = Vec::new();
    for directory in EXPORT_DIRS {
        let directory = export.join(directory);
        if !directory.is_dir() {
            continue;
        }
        let walk = WalkDir::new(&directory)
            .follow_root_links(false)
            .sort_by_file_name();
        for file in walk {
            let file = file.map_err(|err| read_error(&directory, &err))?;
            if !file.file_type().is_file() {
                continue;
            }
            let Ok(name) = file.path().strip_prefix(&export) else {
                continue;
            };
            let Some(relative) = sanitized_relative(&to_slash_lossy(name), None) else {
                continue;
            };
            let bytes = fs::read(file.path()).map_err(|err| read_error(file.path(), &err))?;
            entries.push(ImportEntry { relative, bytes });
        }
    }
    Ok(entries)
}

/// The directories a Reflect Classic export holds.
const EXPORT_DIRS: [&str; 3] = ["daily", "notes", "assets"];

/// A single wrapping directory commonly added by zip tools:
/// `export/notes/a.md` should import as `notes/a.md`.
fn wrapper_prefix(paths: &[String]) -> Option<String> {
    let mut shared: Option<&str> = None;
    for path in paths {
        let parts = parts(path);
        if is_ignored_wrapper_noise(&parts) {
            continue;
        }
        let first = *parts.first()?;
        match shared {
            None => shared = Some(first),
            Some(existing) if existing == first => {}
            Some(_) => return None,
        }
    }
    let shared = shared?;
    if matches!(shared, "daily" | "notes" | "assets") {
        return None;
    }
    Some(shared.to_string())
}

fn sanitized_relative(raw: &str, prefix: Option<&str>) -> Option<String> {
    if raw.starts_with('/') || raw.contains('\0') {
        return None;
    }
    let normalized = to_slash(raw);
    let mut parts = parts(&normalized);
    if parts.contains(&"..") {
        return None;
    }
    if let Some(prefix) = prefix
        && parts.first() == Some(&prefix)
    {
        parts.remove(0);
    }
    if is_ignored_wrapper_noise(&parts) {
        return None;
    }
    if is_junk(parts.last()?) {
        return None;
    }
    Some(parts.join("/"))
}

fn parts(path: &str) -> Vec<&str> {
    path.split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect()
}

fn is_ignored_wrapper_noise(parts: &[&str]) -> bool {
    match parts {
        [] => true,
        [name] if name.eq_ignore_ascii_case(".gitignore") || is_junk(name) => true,
        [first, ..] => is_metadata_dir(first),
    }
}

/// Whether a root component names `.reflect`, `.git`, or `__MACOSX` on any
/// filesystem a graph can live on, not only the one running the import: a
/// `.GIT` written on Linux becomes the real `.git` once the graph is copied to
/// a Mac.
///
/// - APFS and NTFS ignore case, and APFS also matches the `\u{fb02}` ligature
///   to `fl`. `to_uppercase` expands that ligature.
/// - HFS+ ignores some invisible characters.
/// - Windows drops trailing dots and spaces, reads `:` as the start of a stream
///   name, and gives long names a numbered short alias such as `GIT~1`. The
///   number is not always 1: `.reflectignore` also shortens to `REFLEC~`.
fn is_metadata_dir(name: &str) -> bool {
    let folded = name
        .split(':')
        .next()
        .unwrap_or(name)
        .replace(is_hfs_ignorable, "")
        .to_uppercase();
    let folded = folded.trim_end_matches(['.', ' ']);
    if let Some((stem, number)) = folded.split_once('~') {
        return matches!(stem, "REFLEC" | "GIT")
            && !number.is_empty()
            && number.bytes().all(|byte| byte.is_ascii_digit());
    }
    matches!(folded, ".REFLECT" | ".GIT" | "__MACOSX")
}

/// The characters HFS+ skips when it compares names. Git refuses `.git` with
/// the same set (`core.protectHFS`).
fn is_hfs_ignorable(c: char) -> bool {
    matches!(
        c,
        '\u{200c}'..='\u{200f}'
            | '\u{202a}'..='\u{202e}'
            | '\u{206a}'..='\u{206f}'
            | '\u{feff}'
    )
}

fn is_junk(name: &str) -> bool {
    name == ".DS_Store"
        || name == "Thumbs.db"
        || name == "Desktop.ini"
        || name.ends_with(".swp")
        || name.ends_with(".swo")
        || name.ends_with('~')
}

fn is_note_markdown(relative: &str) -> bool {
    let mut parts = relative.split('/');
    let Some(first) = parts.next() else {
        return false;
    };
    matches!(first, "daily" | "notes")
        && Path::new(relative)
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block_on<F: std::future::Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(future)
    }
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::Mutex;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;

    fn entries(pairs: &[(&str, &str)]) -> Vec<ImportEntry> {
        pairs
            .iter()
            .filter_map(|(path, contents)| {
                sanitized_relative(path, None).map(|relative| ImportEntry {
                    relative,
                    bytes: contents.as_bytes().to_vec(),
                })
            })
            .collect()
    }

    /// A single-call import, for tests that exercise extraction and collision
    /// policy without remote assets.
    fn import_entries_into_graph(
        root: &Path,
        entries: Vec<ImportEntry>,
    ) -> AppResult<GraphImportSummary> {
        let entries = dedupe_entries(entries)?;
        ensure_has_notes(&entries)?;
        let assets = RemoteAssets::linked_from(root, [], import_assets::V1_ASSET_URL_PREFIXES)?;
        let prepared = PreparedImport { entries, assets };
        finalize_import(root, prepared, HashMap::new(), |_, _| {})
    }

    fn import_export_into_graph(root: &Path, export_path: &Path) -> AppResult<GraphImportSummary> {
        let prepared = prepare_import(root, export_path)?;
        finalize_import(root, prepared, HashMap::new(), |_, _| {})
    }

    fn no_cancel() -> Arc<AtomicBool> {
        Arc::new(AtomicBool::new(false))
    }

    fn no_progress() -> OnDownloadProgress {
        Arc::new(|_| {})
    }

    fn write_zip(path: &Path, pairs: &[(&str, &str)]) {
        let file = fs::File::create(path).unwrap();
        let mut writer = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default();
        for (name, contents) in pairs {
            writer.start_file(*name, options).unwrap();
            writer.write_all(contents.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }

    fn write_folder(folder: &Path, pairs: &[(&str, &str)]) {
        for (name, contents) in pairs {
            let path = folder.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, contents).unwrap();
        }
    }

    /// Serve canned HTTP responses on a local port: each entry is
    /// `(path, status line, extra headers, body)`. Handles connections until
    /// the expected request count is reached.
    fn serve(
        responses: Vec<(&'static str, &'static str, &'static str, &'static [u8])>,
        expected_requests: usize,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for _ in 0..expected_requests {
                let Ok((stream, _)) = listener.accept() else {
                    return;
                };
                let mut reader = BufReader::new(stream);
                let mut request_line = String::new();
                if reader.read_line(&mut request_line).is_err() {
                    continue;
                }
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header).is_err() || header.trim().is_empty() {
                        break;
                    }
                }
                let requested = request_line.split_whitespace().nth(1).unwrap_or("");
                let mut stream = reader.into_inner();
                match responses.iter().find(|(path, ..)| *path == requested) {
                    Some((_, status, headers, body)) => {
                        let _ = write!(
                            stream,
                            "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n{headers}\r\n",
                            body.len()
                        );
                        let _ = stream.write_all(body);
                    }
                    None => {
                        let _ = write!(
                            stream,
                            "HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
                        );
                    }
                }
            }
        });
        base
    }

    /// Serve a PNG for every path, except that `drops(path, attempt)` closes
    /// the connection unanswered (attempts count from 1 per path).
    fn serve_dropping(drops: impl Fn(&str, usize) -> bool + Send + 'static) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let mut attempts = HashMap::<String, usize>::new();
            while let Ok((stream, _)) = listener.accept() {
                let mut reader = BufReader::new(stream);
                let mut request_line = String::new();
                let _ = reader.read_line(&mut request_line);
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header).is_err() || header.trim().is_empty() {
                        break;
                    }
                }
                let path = request_line.split_whitespace().nth(1).unwrap_or("");
                let attempt = attempts.entry(path.to_string()).or_default();
                *attempt += 1;
                if drops(path, *attempt) {
                    continue;
                }
                let _ = write!(
                    reader.into_inner(),
                    "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: image/png\r\nContent-Length: {}\r\n\r\n{path}",
                    path.len()
                );
            }
        });
        base
    }

    fn serve_generated_assets(expected_requests: usize) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for _ in 0..expected_requests {
                let Ok((stream, _)) = listener.accept() else {
                    return;
                };
                let mut reader = BufReader::new(stream);
                let mut request_line = String::new();
                if reader.read_line(&mut request_line).is_err() {
                    continue;
                }
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header).is_err() || header.trim().is_empty() {
                        break;
                    }
                }
                let requested = request_line.split_whitespace().nth(1).unwrap_or("");
                let body = requested.as_bytes();
                let mut stream = reader.into_inner();
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: image/png\r\nContent-Length: {}\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(body);
            }
        });
        base
    }

    #[cfg(unix)]
    fn open_fd_count() -> Option<usize> {
        ["/proc/self/fd", "/dev/fd"]
            .into_iter()
            .find_map(|path| fs::read_dir(path).ok().map(|entries| entries.count()))
    }

    #[test]
    fn imports_notes_into_the_open_graph() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[
                ("notes/a.md", "# A\n"),
                ("daily/2026-07-04.md", "Today\n"),
                ("assets/pic.bin", "raw"),
            ]),
        )
        .unwrap();

        assert_eq!(
            summary,
            GraphImportSummary {
                imported_files: 3,
                skipped_files: 0,
                downloaded_assets: 0,
                failed_asset_downloads: 0,
                notes_missing_assets: Vec::new(),
                renamed_files: 0,
                merged_files: 0,
                // Non-note files land first: an asset must exist (and be
                // named) before the notes that link it are written.
                changed_paths: vec![
                    "assets/pic.bin".to_string(),
                    "notes/a.md".to_string(),
                    "daily/2026-07-04.md".to_string()
                ],
            }
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            "# A\n"
        );
        assert_eq!(
            fs::read_to_string(root.path().join("daily/2026-07-04.md")).unwrap(),
            "Today\n"
        );
        assert_eq!(
            fs::read(root.path().join("assets/pic.bin")).unwrap(),
            b"raw"
        );
    }

    #[test]
    fn skips_metadata_and_strips_a_wrapper_directory() {
        let root = tempdir().unwrap();
        let zip_path = root.path().join("export.zip");
        write_zip(
            &zip_path,
            &[
                ("Reflect/.gitignore", "ignored"),
                ("Reflect/.reflect/index.sqlite", "stale"),
                ("Reflect/.git/config", "git"),
                ("Reflect/notes/.DS_Store", "junk"),
                ("Reflect/notes/a.md", "# A\n"),
            ],
        );

        let summary = import_export_into_graph(root.path(), &zip_path).unwrap();

        assert_eq!(summary.imported_files, 1);
        assert!(root.path().join("notes/a.md").is_file());
        assert!(!root.path().join(".reflect/index.sqlite").exists());
        assert!(!root.path().join(".git/config").exists());
        assert!(!root.path().join("notes/.DS_Store").exists());
    }

    /// macOS and Windows volumes open the graph's real `.git/` and `.reflect/`
    /// under other spellings. `changed_paths` proves the entries were dropped
    /// on volumes where these are distinct names too.
    #[test]
    fn skips_metadata_directories_under_equivalent_names() {
        let spellings = [
            ".GIT",
            ".Reflect",
            "__macosx",
            ".re\u{fb02}ect",
            ".g\u{200c}it",
            "\u{feff}.reflect",
            ".git.",
            ".reflect ",
            ".git::$INDEX_ALLOCATION",
            "GIT~1",
            "reflec~2",
        ];
        for wrapper in ["", "Reflect/"] {
            for spelling in spellings {
                let root = tempdir().unwrap();
                fs::create_dir(root.path().join(".git")).unwrap();
                fs::create_dir(root.path().join(".reflect")).unwrap();
                let zip_path = root.path().join("export.zip");
                let probe = format!("{wrapper}{spelling}/probe");
                let note = format!("{wrapper}notes/a.md");
                write_zip(&zip_path, &[(&probe, "probe"), (&note, "# A\n")]);

                let summary = import_export_into_graph(root.path(), &zip_path).unwrap();

                assert_eq!(summary.changed_paths, vec!["notes/a.md"], "{probe:?}");
                assert!(!root.path().join(".git/probe").exists(), "{probe:?}");
                assert!(!root.path().join(".reflect/probe").exists(), "{probe:?}");
            }
        }
    }

    #[test]
    fn keeps_directories_that_only_resemble_metadata() {
        for path in [
            ".github/a.yml",
            "git/a.md",
            "git~old/a.md",
            "reflect/a.md",
            "notes/.git.md",
        ] {
            assert_eq!(sanitized_relative(path, None).as_deref(), Some(path));
        }
    }

    #[test]
    fn imports_an_unzipped_folder() {
        let export = tempdir().unwrap();
        write_folder(
            export.path(),
            &[
                ("notes/a.md", "# A\n"),
                ("notes/.DS_Store", "junk"),
                ("daily/2026-07-04.md", "Today\n"),
                ("assets/pic.bin", "raw"),
                (".reflect/index.sqlite", "stale"),
                // Not part of an export: the folder may hold anything.
                ("taxes/2025.md", "private"),
                ("todo.md", "private"),
            ],
        );
        let root = tempdir().unwrap();

        let summary = import_export_into_graph(root.path(), export.path()).unwrap();

        assert_eq!(
            summary.changed_paths,
            vec!["assets/pic.bin", "daily/2026-07-04.md", "notes/a.md"]
        );
        assert!(!root.path().join("notes/.DS_Store").exists());
        assert!(!root.path().join("taxes").exists());
        assert!(!root.path().join("todo.md").exists());
    }

    /// Unzipping can leave the export one folder down, next to Finder's files.
    #[test]
    fn finds_an_unzipped_export_one_folder_down() {
        let export = tempdir().unwrap();
        write_folder(
            export.path(),
            &[(".DS_Store", "junk"), ("Reflect/notes/a.md", "# A\n")],
        );
        let root = tempdir().unwrap();

        let summary = import_export_into_graph(root.path(), export.path()).unwrap();

        assert_eq!(summary.changed_paths, vec!["notes/a.md"]);
    }

    #[test]
    fn rejects_a_folder_without_notes() {
        let export = tempdir().unwrap();
        write_folder(export.path(), &[("taxes/2025.md", "private")]);
        let root = tempdir().unwrap();

        let result = import_export_into_graph(root.path(), export.path());

        assert!(matches!(result, Err(AppError::NotFound { .. })));
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_is_not_taken_for_the_export_one_folder_down() {
        let outside = tempdir().unwrap();
        write_folder(outside.path(), &[("notes/secret.md", "secret")]);
        let export = tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), export.path().join("Reflect")).unwrap();
        let root = tempdir().unwrap();

        let result = import_export_into_graph(root.path(), export.path());

        assert!(matches!(result, Err(AppError::NotFound { .. })));
        assert!(!root.path().join("notes/secret.md").exists());
    }

    /// Both names mean `notes/trips/lisbon.md` in the graph.
    #[cfg(unix)]
    #[test]
    fn rejects_a_folder_with_conflicting_entries() {
        let export = tempdir().unwrap();
        write_folder(
            export.path(),
            &[
                ("notes/trips/lisbon.md", "one"),
                ("notes/trips\\lisbon.md", "two"),
            ],
        );
        let root = tempdir().unwrap();

        let result = import_export_into_graph(root.path(), export.path());

        assert!(matches!(result, Err(AppError::Io { .. })));
        assert!(!root.path().join("notes").exists());
    }

    #[cfg(unix)]
    #[test]
    fn folder_symlinks_are_not_followed() {
        use std::os::unix::fs::symlink;
        let outside = tempdir().unwrap();
        write_folder(outside.path(), &[("secret.md", "secret")]);
        let export = tempdir().unwrap();
        write_folder(export.path(), &[("notes/a.md", "# A\n")]);
        symlink(outside.path(), export.path().join("daily")).unwrap();
        symlink(outside.path(), export.path().join("notes/linked")).unwrap();
        symlink(
            outside.path().join("secret.md"),
            export.path().join("notes/secret.md"),
        )
        .unwrap();
        let root = tempdir().unwrap();

        let summary = import_export_into_graph(root.path(), export.path()).unwrap();

        assert_eq!(summary.changed_paths, vec!["notes/a.md"]);
    }

    /// A fresh graph seeds `notes/how-to-use-reflect.md` and every Reflect
    /// Classic export carries its own differing copy. The conflicting note
    /// lands under a suffixed name, with the existing note untouched.
    #[test]
    fn conflicting_notes_import_under_suffixed_names() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        fs::write(root.path().join("notes/a.md"), "# Mine\n").unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[("notes/a.md", "# Reflect Classic\n")]),
        )
        .unwrap();

        assert_eq!(summary.imported_files, 1);
        assert_eq!(summary.renamed_files, 1);
        assert_eq!(summary.changed_paths, vec!["notes/a-2.md".to_string()]);
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            "# Mine\n"
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a-2.md")).unwrap(),
            "# Reflect Classic\n"
        );
    }

    /// A conflicting daily note merges instead of renaming: one day, one
    /// note (a suffixed daily filename would fall out of the daily stream).
    /// The imported entry's duplicate date heading is dropped.
    #[test]
    fn conflicting_daily_notes_merge_into_the_existing_note() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("daily")).unwrap();
        fs::write(
            root.path().join("daily/2026-07-04.md"),
            "# July 4th, 2026\n\n- written in Reflect Open\n",
        )
        .unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[(
                "daily/2026-07-04.md",
                "---\nid: abc\n---\n\n# July 4th, 2026\n\n- written in Reflect Classic\n",
            )]),
        )
        .unwrap();

        assert_eq!(summary.imported_files, 0);
        assert_eq!(summary.merged_files, 1);
        assert_eq!(
            summary.changed_paths,
            vec!["daily/2026-07-04.md".to_string()]
        );
        assert_eq!(
            fs::read_to_string(root.path().join("daily/2026-07-04.md")).unwrap(),
            "# July 4th, 2026\n\n- written in Reflect Open\n\n- written in Reflect Classic\n"
        );
    }

    /// Re-importing the same export after a daily merge must not append the
    /// body again.
    #[test]
    fn reimporting_after_a_daily_merge_is_idempotent() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("daily")).unwrap();
        fs::write(
            root.path().join("daily/2026-07-04.md"),
            "# July 4th, 2026\n\n- written in Reflect Open\n",
        )
        .unwrap();
        let pairs = [(
            "daily/2026-07-04.md",
            "# July 4th, 2026\n\n- written in Reflect Classic\n",
        )];
        import_entries_into_graph(root.path(), entries(&pairs)).unwrap();

        let second = import_entries_into_graph(root.path(), entries(&pairs)).unwrap();

        assert_eq!(second.merged_files, 0);
        assert_eq!(second.skipped_files, 1);
        assert!(second.changed_paths.is_empty());
        assert_eq!(
            fs::read_to_string(root.path().join("daily/2026-07-04.md")).unwrap(),
            "# July 4th, 2026\n\n- written in Reflect Open\n\n- written in Reflect Classic\n"
        );
    }

    /// A daily entry that is nothing but its date heading (and frontmatter)
    /// has no body to merge, so the existing note stays untouched.
    #[test]
    fn empty_daily_bodies_do_not_merge() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("daily")).unwrap();
        fs::write(
            root.path().join("daily/2026-07-04.md"),
            "# July 4th, 2026\n\n- kept\n",
        )
        .unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[("daily/2026-07-04.md", "# July 4th, 2026\n")]),
        )
        .unwrap();

        assert_eq!(summary.merged_files, 0);
        assert_eq!(summary.skipped_files, 1);
        assert_eq!(
            fs::read_to_string(root.path().join("daily/2026-07-04.md")).unwrap(),
            "# July 4th, 2026\n\n- kept\n"
        );
    }

    /// Non-dated files under `daily/` are ordinary notes: conflicts rename
    /// rather than merge.
    #[test]
    fn undated_daily_conflicts_rename_instead_of_merging() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("daily")).unwrap();
        fs::write(root.path().join("daily/scratch.md"), "# Mine\n").unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[("daily/scratch.md", "# Reflect Classic\n")]),
        )
        .unwrap();

        assert_eq!(summary.renamed_files, 1);
        assert_eq!(summary.merged_files, 0);
        assert_eq!(
            fs::read_to_string(root.path().join("daily/scratch-2.md")).unwrap(),
            "# Reflect Classic\n"
        );
    }

    /// Does the filesystem under `dir` treat `probe` as the same path as
    /// `existing`? True on macOS's case-insensitive APFS for case-only
    /// variants and for `ß`/`ss` (its case folding maps one to the other);
    /// false on case-sensitive filesystems, where the alias tests below
    /// have nothing to exercise and bow out.
    fn filesystem_folds(dir: &Path, existing: &str, probe: &str) -> bool {
        fs::write(dir.join(existing), b"probe").unwrap();
        let folded = dir.join(probe).exists();
        fs::remove_file(dir.join(existing)).unwrap();
        folded
    }

    fn note_file_names(root: &Path) -> Vec<String> {
        let mut names = fs::read_dir(root.join("notes"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        names.sort();
        names
    }

    /// An export holding both `füsse.md` and `füße.md` (distinct notes that
    /// macOS folds to one path) imports both, the aliased one under a `-2`
    /// suffix.
    #[test]
    fn filesystem_aliased_names_import_under_suffixed_names() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        if !filesystem_folds(&root.path().join("notes"), "füsse.md", "füße.md") {
            return;
        }

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[
                ("notes/füsse.md", "# Swiss\n"),
                ("notes/füße.md", "# German\n"),
            ]),
        )
        .unwrap();

        assert_eq!(summary.imported_files, 2);
        assert_eq!(summary.renamed_files, 1);
        assert_eq!(
            summary.changed_paths,
            vec!["notes/füsse.md".to_string(), "notes/füße-2.md".to_string()]
        );
        assert_eq!(
            note_file_names(root.path()),
            vec!["füsse.md".to_string(), "füße-2.md".to_string()]
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/füsse.md")).unwrap(),
            "# Swiss\n"
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/füße-2.md")).unwrap(),
            "# German\n"
        );
    }

    #[test]
    fn reimporting_after_an_alias_rename_is_idempotent() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        if !filesystem_folds(&root.path().join("notes"), "füsse.md", "füße.md") {
            return;
        }
        let pairs = [
            ("notes/füsse.md", "# Swiss\n"),
            ("notes/füße.md", "# German\n"),
        ];
        import_entries_into_graph(root.path(), entries(&pairs)).unwrap();

        let second = import_entries_into_graph(root.path(), entries(&pairs)).unwrap();

        assert_eq!(second.imported_files, 0);
        assert_eq!(second.skipped_files, 2);
        assert_eq!(second.renamed_files, 0);
        assert_eq!(
            note_file_names(root.path()),
            vec!["füsse.md".to_string(), "füße-2.md".to_string()]
        );
    }

    /// A rename must not take a name a later zip entry owns: with
    /// `füße-2.md` in the export, the aliased `füße.md` skips to `-3`.
    #[test]
    fn alias_rename_never_takes_a_name_the_export_owns() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        if !filesystem_folds(&root.path().join("notes"), "füsse.md", "füße.md") {
            return;
        }

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[
                ("notes/füsse.md", "# Swiss\n"),
                ("notes/füße.md", "# German\n"),
                ("notes/füße-2.md", "# Other\n"),
            ]),
        )
        .unwrap();

        assert_eq!(summary.imported_files, 3);
        assert_eq!(summary.renamed_files, 1);
        assert_eq!(
            fs::read_to_string(root.path().join("notes/füße-3.md")).unwrap(),
            "# German\n"
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/füße-2.md")).unwrap(),
            "# Other\n"
        );
    }

    /// An existing graph note whose name merely case-aliases an entry is not
    /// an overwrite: the entry is a distinct note and lands suffixed.
    #[test]
    fn case_aliased_existing_note_gets_a_suffix_instead_of_a_refusal() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        if !filesystem_folds(&root.path().join("notes"), "API.md", "api.md") {
            return;
        }
        fs::write(root.path().join("notes/API.md"), "# Theirs\n").unwrap();

        let summary =
            import_entries_into_graph(root.path(), entries(&[("notes/api.md", "# Mine\n")]))
                .unwrap();

        assert_eq!(summary.imported_files, 1);
        assert_eq!(summary.renamed_files, 1);
        assert_eq!(
            fs::read_to_string(root.path().join("notes/API.md")).unwrap(),
            "# Theirs\n"
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/api-2.md")).unwrap(),
            "# Mine\n"
        );
    }

    /// A conflicting asset lands under a suffixed name, and the imported
    /// notes' literal `assets/…` links are rewritten to follow it. Unlike
    /// note links (which resolve by title), asset links are paths.
    #[test]
    fn conflicting_assets_rename_and_imported_links_follow() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("assets")).unwrap();
        fs::write(root.path().join("assets/pic.bin"), b"theirs").unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[
                ("notes/a.md", "![](assets/pic.bin)\n\nsee assets/pic.bin\n"),
                ("assets/pic.bin", "mine"),
            ]),
        )
        .unwrap();

        assert_eq!(summary.imported_files, 2);
        assert_eq!(summary.renamed_files, 1);
        assert_eq!(
            fs::read(root.path().join("assets/pic.bin")).unwrap(),
            b"theirs"
        );
        assert_eq!(
            fs::read(root.path().join("assets/pic-2.bin")).unwrap(),
            b"mine"
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            "![](assets/pic-2.bin)\n\nsee assets/pic-2.bin\n"
        );
    }

    /// The same policy covers names the filesystem merely aliases together
    /// (case-insensitive APFS): the aliased asset renames instead of failing.
    #[test]
    fn aliased_assets_rename_instead_of_failing() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("assets")).unwrap();
        if !filesystem_folds(&root.path().join("assets"), "PIC.bin", "pic.bin") {
            return;
        }
        fs::write(root.path().join("assets/PIC.bin"), b"theirs").unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[
                ("notes/a.md", "![](assets/pic.bin)\n"),
                ("assets/pic.bin", "mine"),
            ]),
        )
        .unwrap();

        assert_eq!(summary.imported_files, 2);
        assert_eq!(summary.renamed_files, 1);
        assert_eq!(
            fs::read(root.path().join("assets/PIC.bin")).unwrap(),
            b"theirs"
        );
        assert_eq!(
            fs::read(root.path().join("assets/pic-2.bin")).unwrap(),
            b"mine"
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            "![](assets/pic-2.bin)\n"
        );
    }

    /// Identical bytes under an aliased name are already in the graph: skip
    /// them rather than minting a suffixed duplicate.
    #[test]
    fn identical_content_under_an_aliased_name_is_skipped() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        if !filesystem_folds(&root.path().join("notes"), "API.md", "api.md") {
            return;
        }
        fs::write(root.path().join("notes/API.md"), "# Same\n").unwrap();

        let summary =
            import_entries_into_graph(root.path(), entries(&[("notes/api.md", "# Same\n")]))
                .unwrap();

        assert_eq!(summary.imported_files, 0);
        assert_eq!(summary.skipped_files, 1);
        assert_eq!(summary.renamed_files, 0);
        assert_eq!(note_file_names(root.path()), vec!["API.md".to_string()]);
    }

    #[test]
    fn identical_existing_files_are_skipped() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        fs::write(root.path().join("notes/a.md"), "# Same\n").unwrap();

        let summary =
            import_entries_into_graph(root.path(), entries(&[("notes/a.md", "# Same\n")])).unwrap();

        assert_eq!(
            summary,
            GraphImportSummary {
                imported_files: 0,
                skipped_files: 1,
                downloaded_assets: 0,
                failed_asset_downloads: 0,
                notes_missing_assets: Vec::new(),
                renamed_files: 0,
                merged_files: 0,
                changed_paths: Vec::new(),
            }
        );
    }

    #[test]
    fn identical_duplicate_entries_import_once() {
        let root = tempdir().unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[("notes/a.md", "# Same\n"), ("notes/a.md", "# Same\n")]),
        )
        .unwrap();

        assert_eq!(
            summary,
            GraphImportSummary {
                imported_files: 1,
                skipped_files: 0,
                downloaded_assets: 0,
                failed_asset_downloads: 0,
                notes_missing_assets: Vec::new(),
                renamed_files: 0,
                merged_files: 0,
                changed_paths: vec!["notes/a.md".to_string()],
            }
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            "# Same\n"
        );
    }

    #[test]
    fn conflicting_duplicate_entries_reject_before_writing() {
        let root = tempdir().unwrap();

        let result = import_entries_into_graph(
            root.path(),
            entries(&[("notes/a.md", "# First\n"), ("notes/a.md", "# Second\n")]),
        );

        match result.unwrap_err() {
            AppError::Io { message, .. } => assert!(message.contains("conflicting entries")),
            other => panic!("expected a duplicate-entry IO error, got {other:?}"),
        }
        assert!(!root.path().join("notes/a.md").exists());
    }

    /// An evicted iCloud placeholder occupies its note's name with unknowable
    /// content, so the entry renames rather than racing the download.
    #[test]
    fn evicted_icloud_placeholder_renames_the_entry() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes")).unwrap();
        fs::write(root.path().join("notes/.a.md.icloud"), "placeholder").unwrap();

        let summary = import_entries_into_graph(
            root.path(),
            entries(&[("notes/a.md", "# Reflect Classic\n")]),
        )
        .unwrap();

        assert_eq!(summary.imported_files, 1);
        assert_eq!(summary.renamed_files, 1);
        assert!(!root.path().join("notes/a.md").exists());
        assert!(root.path().join("notes/.a.md.icloud").exists());
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a-2.md")).unwrap(),
            "# Reflect Classic\n"
        );
    }

    #[test]
    fn rejects_archives_without_notes() {
        let root = tempdir().unwrap();

        let result = import_entries_into_graph(root.path(), entries(&[("assets/pic.bin", "raw")]));

        assert!(result.is_err());
        assert!(!root.path().join("assets/pic.bin").exists());
    }

    fn import_zip_downloading_from(
        root: &Path,
        zip_path: &Path,
        prefix: &str,
    ) -> AppResult<GraphImportSummary> {
        let prepared = prepare_import_from(root, zip_path, &[prefix])?;
        let downloads = block_on(prepared.assets.download(
            "Reflect/test",
            no_cancel(),
            no_progress(),
        ))?;
        finalize_import(root, prepared, downloads, |_, _| {})
    }

    #[test]
    fn downloads_remote_assets_and_rewrites_links() {
        let root = tempdir().unwrap();
        let base = serve(
            vec![
                (
                    "/photo?alt=media&token=t",
                    "200 OK",
                    "Content-Type: image/webp\r\nContent-Disposition: inline; filename=\"Trip Photo.webp\"\r\n",
                    b"webp bytes",
                ),
                (
                    "/memo?alt=media&token=u",
                    "200 OK",
                    "Content-Type: audio/mp4\r\n",
                    b"audio bytes",
                ),
                (
                    "/users%2Fabc%2F9c2c28?alt=media&token=v",
                    "200 OK",
                    "Content-Type: image/png\r\nContent-Disposition: inline; filename*=utf-8''9c2c28\r\n",
                    b"png bytes",
                ),
            ],
            3,
        );
        let zip_path = root.path().join("export.zip");
        let markdown = format!(
            "![]({base}photo?alt=media\\&token=t)\n\n[memo.m4a]({base}memo?alt=media\\&token=u)\n\n![]({base}users%2Fabc%2F9c2c28?alt=media\\&token=v)\n"
        );
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);

        let summary = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(summary.imported_files, 1);
        assert_eq!(summary.downloaded_assets, 3);
        assert_eq!(summary.failed_asset_downloads, 0);
        assert!(
            summary
                .changed_paths
                .contains(&"assets/trip-photo.webp".to_string())
        );
        assert!(
            summary
                .changed_paths
                .contains(&"assets/memo.m4a".to_string())
        );
        assert_eq!(
            fs::read(root.path().join("assets/trip-photo.webp")).unwrap(),
            b"webp bytes"
        );
        assert_eq!(
            fs::read(root.path().join("assets/memo.m4a")).unwrap(),
            b"audio bytes"
        );
        assert_eq!(
            fs::read(root.path().join("assets/9c2c28.png")).unwrap(),
            b"png bytes"
        );
        let note = fs::read_to_string(root.path().join("daily/2026-07-04.md")).unwrap();
        assert_eq!(
            note,
            "![](assets/trip-photo.webp)\n\n[memo.m4a](assets/memo.m4a)\n\n![](assets/9c2c28.png)\n"
        );
    }

    #[test]
    #[cfg(unix)]
    fn downloaded_assets_do_not_hold_file_descriptors_until_finalize() {
        const ASSET_COUNT: usize = 80;

        let root = tempdir().unwrap();
        let base = serve_generated_assets(ASSET_COUNT);
        let zip_path = root.path().join("export.zip");
        let markdown = (0..ASSET_COUNT)
            .map(|index| format!("![]({base}asset-{index}?alt=media\\&token={index})\n"))
            .collect::<String>();
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);

        let prepared = prepare_import_from(root.path(), &zip_path, &[&base]).unwrap();
        let Some(before) = open_fd_count() else {
            return;
        };
        let downloads = block_on(prepared.assets.download(
            "Reflect/test",
            no_cancel(),
            no_progress(),
        ))
        .unwrap();
        let Some(after) = open_fd_count() else {
            return;
        };

        assert_eq!(downloads.len(), ASSET_COUNT);
        assert!(
            after.saturating_sub(before) < ASSET_COUNT / 4,
            "asset downloads kept too many file descriptors open: before {before}, after {after}"
        );

        let summary = finalize_import(root.path(), prepared, downloads, |_, _| {}).unwrap();
        assert_eq!(summary.imported_files, 1);
        assert_eq!(summary.downloaded_assets, ASSET_COUNT);
        assert_eq!(summary.failed_asset_downloads, 0);
        assert_eq!(
            summary
                .changed_paths
                .iter()
                .filter(|path| path.starts_with("assets/"))
                .count(),
            ASSET_COUNT
        );
    }

    #[test]
    fn identical_assets_under_one_name_share_one_file() {
        let root = tempdir().unwrap();
        let response: (&str, &str, &str, &[u8]) = (
            "",
            "200 OK",
            "Content-Type: image/png\r\nContent-Disposition: inline; filename=\"pic.png\"\r\n",
            b"png bytes",
        );
        let base = serve(
            vec![
                ("/a?alt=media&token=t", response.1, response.2, response.3),
                ("/b?alt=media&token=u", response.1, response.2, response.3),
            ],
            2,
        );
        let zip_path = root.path().join("export.zip");
        let markdown =
            format!("![]({base}a?alt=media\\&token=t)\n\n![]({base}b?alt=media\\&token=u)\n");
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);

        let summary = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(summary.downloaded_assets, 2);
        let asset_paths: Vec<_> = summary
            .changed_paths
            .iter()
            .filter(|path| path.starts_with("assets/"))
            .collect();
        assert_eq!(asset_paths, ["assets/pic.png"]);
        assert!(!root.path().join("assets/pic-2.png").exists());
        let note = fs::read_to_string(root.path().join("daily/2026-07-04.md")).unwrap();
        assert_eq!(note, "![](assets/pic.png)\n\n![](assets/pic.png)\n");
    }

    #[test]
    fn gone_assets_keep_their_remote_links() {
        let root = tempdir().unwrap();
        let base = serve(vec![], 1);
        let zip_path = root.path().join("export.zip");
        let markdown = format!("![]({base}deleted?alt=media\\&token=t)\n");
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);

        let summary = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(summary.imported_files, 1);
        assert_eq!(summary.downloaded_assets, 0);
        assert_eq!(summary.failed_asset_downloads, 1);
        let note = fs::read_to_string(root.path().join("daily/2026-07-04.md")).unwrap();
        assert_eq!(note, markdown);
        assert!(!root.path().join("assets").join("deleted").exists());
    }

    /// One import at a time: a second `begin` while the slot is held must
    /// error (it would clear a cancel meant for the running import), and the
    /// slot frees once the guard drops.
    #[test]
    fn a_second_import_cannot_begin_while_one_runs() {
        let cancel = ImportCancel::default();

        let guard = cancel.begin().unwrap();
        assert!(cancel.begin().is_err());

        cancel.cancel();
        drop(guard);
        let _rearmed = cancel.begin().unwrap();
        assert!(cancel.ensure_active().is_ok());
    }

    #[test]
    fn download_progress_reports_every_settled_url() {
        let root = tempdir().unwrap();
        let base = serve_generated_assets(3);
        let zip_path = root.path().join("export.zip");
        let markdown = (0..3)
            .map(|index| format!("![]({base}asset-{index}?alt=media\\&token={index})\n"))
            .collect::<String>();
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);
        let prepared = prepare_import_from(root.path(), &zip_path, &[&base]).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = Arc::clone(&seen);

        block_on(prepared.assets.download(
            "Reflect/test",
            no_cancel(),
            Arc::new(move |progress| record.lock().unwrap().push(progress)),
        ))
        .unwrap();

        let seen = seen.lock().unwrap();
        for settled in 1..=3 {
            assert!(seen.iter().any(|progress| progress.settled == settled));
        }
        assert!(
            seen.iter()
                .all(|progress| progress.total == 3 && progress.retrying == 0)
        );
        // Each body is its own path, `/asset-0?alt=media&token=0`.
        let received = 3 * "/asset-0?alt=media&token=0".len() as u64;
        assert_eq!(seen.last().unwrap().received_bytes, received);
    }

    #[test]
    fn download_progress_reports_a_retry_until_it_settles() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|_, attempt| attempt <= 2);
        let export = tempdir().unwrap();
        write_folder(
            export.path(),
            &[("notes/a.md", format!("![]({base}photo)\n").as_str())],
        );
        let prepared = prepare_import_from(root.path(), export.path(), &[&base]).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = Arc::clone(&seen);

        block_on(prepared.assets.download(
            "Reflect/test",
            no_cancel(),
            Arc::new(move |progress| {
                record
                    .lock()
                    .unwrap()
                    .push((progress.settled, progress.retrying));
            }),
        ))
        .unwrap();

        // A slow download reports its bytes in between.
        let mut seen = seen.lock().unwrap().clone();
        seen.dedup();
        assert_eq!(seen, vec![(0, 1), (1, 0)]);
    }

    /// A cancelled import stops downloading and errors before any graph
    /// write, so the graph is untouched and the import can be rerun.
    #[test]
    fn cancelled_downloads_abort_before_any_write() {
        let root = tempdir().unwrap();
        let base = serve_generated_assets(1);
        let zip_path = root.path().join("export.zip");
        let markdown = format!("![]({base}photo?alt=media\\&token=t)\n");
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);
        let prepared = prepare_import_from(root.path(), &zip_path, &[&base]).unwrap();
        let cancelled = Arc::new(AtomicBool::new(true));

        let result = block_on(
            prepared
                .assets
                .download("Reflect/test", cancelled, no_progress()),
        );

        match result.err() {
            Some(AppError::Io { message, .. }) => assert!(message.contains("cancelled")),
            other => panic!("expected a cancellation error, got {other:?}"),
        }
        assert!(!root.path().join("daily/2026-07-04.md").exists());
        assert!(!root.path().join("assets").exists());
    }

    #[test]
    fn write_progress_counts_every_entry() {
        let root = tempdir().unwrap();
        let entries = entries(&[
            ("notes/a.md", "# A\n"),
            ("daily/2026-07-04.md", "Today\n"),
            ("assets/pic.bin", "raw"),
        ]);
        let prepared = PreparedImport {
            entries: dedupe_entries(entries).unwrap(),
            assets: RemoteAssets::linked_from(
                root.path(),
                [],
                import_assets::V1_ASSET_URL_PREFIXES,
            )
            .unwrap(),
        };
        let mut seen = Vec::new();

        finalize_import(root.path(), prepared, HashMap::new(), |done, total| {
            seen.push((done, total))
        })
        .unwrap();

        assert_eq!(seen, vec![(1, 3), (2, 3), (3, 3)]);
    }

    #[test]
    fn dropped_download_is_retried() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|_, attempt| attempt <= 2);
        let zip_path = root.path().join("export.zip");
        write_zip(
            &zip_path,
            &[("notes/a.md", format!("![]({base}photo)\n").as_str())],
        );

        let summary = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(summary.downloaded_assets, 1);
        assert_eq!(summary.failed_asset_downloads, 0);
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            "![](assets/photo.png)\n"
        );
    }

    /// One attachment that never downloads must not stop the import, and
    /// importing again once it does download finishes the notes in place.
    #[test]
    fn failing_download_keeps_its_link_until_the_next_import() {
        let root = tempdir().unwrap();
        let broken = Arc::new(AtomicBool::new(true));
        let still_broken = Arc::clone(&broken);
        let base =
            serve_dropping(move |path, _| path == "/broken" && still_broken.load(Ordering::SeqCst));
        let zip_path = root.path().join("export.zip");
        let markdown = format!("![]({base}photo)\n\n![]({base}broken)\n");
        write_zip(
            &zip_path,
            &[
                ("notes/a.md", markdown.as_str()),
                ("daily/2026-07-04.md", markdown.as_str()),
                ("daily/2026-07-05.md", markdown.as_str()),
            ],
        );
        fs::create_dir_all(root.path().join("daily")).unwrap();
        fs::write(root.path().join("daily/2026-07-05.md"), "Mine\n").unwrap();
        let read = |path: &str| fs::read_to_string(root.path().join(path)).unwrap();

        let first = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(first.downloaded_assets, 1);
        assert_eq!(first.failed_asset_downloads, 1);
        let partial = format!("![](assets/photo.png)\n\n![]({base}broken)\n");
        assert_eq!(read("notes/a.md"), partial);
        assert_eq!(read("daily/2026-07-04.md"), partial);
        assert_eq!(read("daily/2026-07-05.md"), format!("Mine\n\n{partial}"));

        broken.store(false, Ordering::SeqCst);
        let second = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(second.failed_asset_downloads, 0);
        assert_eq!(second.notes_missing_assets, Vec::new());
        assert_eq!(second.renamed_files, 0);
        let complete = "![](assets/photo.png)\n\n![](assets/broken.png)\n";
        assert_eq!(read("notes/a.md"), complete);
        assert_eq!(read("daily/2026-07-04.md"), complete);
        assert_eq!(read("daily/2026-07-05.md"), format!("Mine\n\n{complete}"));
        assert!(!root.path().join("notes/a-2.md").exists());
    }

    /// Different attachments can fail on each import. The notes must still be
    /// recognized, keep what is local, and never go back to a remote link.
    #[test]
    fn imports_with_different_failures_complete_the_same_notes() {
        let root = tempdir().unwrap();
        let broken = Arc::new(Mutex::new("/b"));
        let still_broken = Arc::clone(&broken);
        let base = serve_dropping(move |path, _| path == *still_broken.lock().unwrap());
        let zip_path = root.path().join("export.zip");
        let markdown = format!("![]({base}a) and ![]({base}b)\n");
        write_zip(
            &zip_path,
            &[
                ("notes/new.md", markdown.as_str()),
                ("notes/renamed.md", markdown.as_str()),
                ("daily/2026-07-05.md", markdown.as_str()),
            ],
        );
        for path in ["notes/renamed.md", "daily/2026-07-05.md"] {
            let target = root.path().join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, "Mine\n").unwrap();
        }
        let read = |path: &str| fs::read_to_string(root.path().join(path)).unwrap();

        import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();
        let partial = format!("![](assets/a.png) and ![]({base}b)\n");
        assert_eq!(read("notes/new.md"), partial);
        assert_eq!(read("notes/renamed-2.md"), partial);
        assert_eq!(read("daily/2026-07-05.md"), format!("Mine\n\n{partial}"));

        // Every note already has `/a`, so failing to download it again leaves
        // nothing missing.
        *broken.lock().unwrap() = "/a";
        let complete = "![](assets/a.png) and ![](assets/b.png)\n";
        for expected_changes in [4, 0] {
            let summary = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();
            // The three notes and `assets/b.png`, then nothing.
            assert_eq!(summary.changed_paths.len(), expected_changes);
            assert_eq!(summary.failed_asset_downloads, 0);
            assert_eq!(summary.notes_missing_assets, Vec::new());
            assert_eq!(read("notes/new.md"), complete);
            assert_eq!(read("notes/renamed.md"), "Mine\n");
            assert_eq!(read("notes/renamed-2.md"), complete);
            assert_eq!(read("daily/2026-07-05.md"), format!("Mine\n\n{complete}"));
            assert_eq!(fs::read_dir(root.path().join("notes")).unwrap().count(), 3);
        }
    }

    /// An edited copy is the user's own text: it is never relinked.
    #[test]
    fn edited_copies_are_left_alone() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|_, _| false);
        let zip_path = root.path().join("export.zip");
        let markdown = format!("![]({base}a)\n");
        write_zip(&zip_path, &[("notes/a.md", markdown.as_str())]);
        fs::create_dir_all(root.path().join("notes")).unwrap();
        let edited = format!("{markdown}\nMy edit\n");
        fs::write(root.path().join("notes/a.md"), "Mine\n").unwrap();
        fs::write(root.path().join("notes/a-2.md"), &edited).unwrap();

        import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        let read = |path: &str| fs::read_to_string(root.path().join(path)).unwrap();
        assert_eq!(read("notes/a.md"), "Mine\n");
        assert_eq!(read("notes/a-2.md"), edited);
        assert_eq!(read("notes/a-3.md"), "![](assets/a.png)\n");
    }

    /// The zip's image was renamed by an earlier import. A repeat import must
    /// keep pointing at that copy, not at the user's image of the same name.
    #[test]
    fn reimporting_after_an_asset_rename_is_idempotent() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("assets")).unwrap();
        fs::write(root.path().join("assets/pic.png"), "mine").unwrap();
        let export = [
            ("notes/a.md", "![](assets/pic.png)\n"),
            ("assets/pic.png", "exported"),
        ];

        import_entries_into_graph(root.path(), entries(&export)).unwrap();
        let second = import_entries_into_graph(root.path(), entries(&export)).unwrap();

        assert_eq!(second.skipped_files, 2);
        assert!(second.changed_paths.is_empty(), "{second:?}");
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            "![](assets/pic-2.png)\n"
        );
    }

    /// The user's own image is not the export's failed attachment, even when
    /// the text around both is the same.
    #[test]
    fn failed_attachment_is_not_mistaken_for_a_local_image() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|path, _| path == "/broken");
        let zip_path = root.path().join("export.zip");
        let broken = format!("![]({base}broken)\n");
        write_zip(
            &zip_path,
            &[
                ("notes/a.md", broken.as_str()),
                ("daily/2026-07-05.md", broken.as_str()),
                ("notes/other.md", format!("![]({base}photo)\n").as_str()),
            ],
        );
        for path in ["notes/a.md", "daily/2026-07-05.md"] {
            let target = root.path().join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, "![](assets/mine.png)\n").unwrap();
        }

        import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        let read = |path: &str| fs::read_to_string(root.path().join(path)).unwrap();
        assert_eq!(
            read("daily/2026-07-05.md"),
            format!("![](assets/mine.png)\n\n{broken}")
        );
        assert_eq!(read("notes/a.md"), "![](assets/mine.png)\n");
        assert_eq!(read("notes/a-2.md"), broken);
    }

    /// A damaged record must not turn an attachment link into a note link.
    #[test]
    fn download_record_only_points_into_assets() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|path, _| path == "/broken");
        let zip_path = root.path().join("export.zip");
        let broken = format!("![]({base}broken)\n");
        write_zip(
            &zip_path,
            &[
                ("notes/a.md", broken.as_str()),
                ("notes/other.md", format!("![]({base}photo)\n").as_str()),
            ],
        );
        fs::create_dir_all(root.path().join("notes")).unwrap();
        fs::create_dir_all(root.path().join(".reflect")).unwrap();
        fs::write(root.path().join("notes/mine.md"), "Mine\n").unwrap();
        let key = reflect_utils::sha256_hex(format!("{base}broken").as_bytes());
        fs::write(
            root.path().join(".reflect/imported-assets.json"),
            format!(r#"{{"{key}":"notes/mine.md"}}"#),
        )
        .unwrap();

        import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        let note = fs::read_to_string(root.path().join("notes/a.md")).unwrap();
        assert_eq!(note, broken);
    }

    /// The record of downloads lives in the graph, so it must not hold the
    /// attachments' access keys.
    #[test]
    fn download_record_holds_no_urls() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|_, _| false);
        let zip_path = root.path().join("export.zip");
        write_zip(
            &zip_path,
            &[("notes/a.md", format!("![]({base}a?key=secret)\n").as_str())],
        );

        import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        let record = fs::read_to_string(root.path().join(".reflect/imported-assets.json")).unwrap();
        assert!(record.contains("assets/a.png"), "{record}");
        assert!(!record.contains("secret"), "{record}");
    }

    /// A replaced attachment must not make a note show another file's contents.
    #[cfg(unix)]
    #[test]
    fn download_record_ignores_symlinks() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|path, _| path == "/gone");
        let note = format!("![]({base}gone)\n");
        let other = format!("![]({base}photo)\n");
        write_folder(
            root.path(),
            &[
                ("notes/a.md", &note),
                ("notes/b.md", &other),
                ("notes/mine.md", "Mine\n"),
            ],
        );
        fs::create_dir_all(root.path().join("assets")).unwrap();
        fs::create_dir_all(root.path().join(".reflect")).unwrap();
        std::os::unix::fs::symlink("../notes/mine.md", root.path().join("assets/gone.png"))
            .unwrap();
        let key = sha256_hex(format!("{base}gone").as_bytes());
        fs::write(
            root.path().join(".reflect/imported-assets.json"),
            format!(r#"{{"{key}":"assets/gone.png"}}"#),
        )
        .unwrap();

        let summary =
            fetch_missing_from(root.path(), &["notes/a.md", "notes/b.md"], &base).unwrap();

        assert_eq!(summary.downloaded_assets, 1);
        assert_eq!(
            summary.notes_missing_assets,
            vec![missing("notes/a.md", &base, &["gone"])]
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            note
        );
    }

    fn missing(path: &str, base: &str, names: &[&str]) -> NoteMissingAssets {
        let mut assets: Vec<String> = names
            .iter()
            .map(|name| sha256_hex(format!("{base}{name}").as_bytes()))
            .collect();
        assets.sort();
        NoteMissingAssets {
            path: path.to_string(),
            assets,
        }
    }

    /// The dialog opens these notes, so each path must be where the note is now.
    #[test]
    fn missing_attachments_are_listed_by_final_note_path() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|path, _| path != "/photo");
        let zip_path = root.path().join("export.zip");
        let one = format!("![]({base}photo)\n\n![]({base}gone-1)\n");
        let two = format!("![]({base}gone-1)\n\n![]({base}gone-2)\n\n![]({base}gone-2)\n");
        write_zip(
            &zip_path,
            &[
                ("notes/new.md", one.as_str()),
                ("notes/renamed.md", two.as_str()),
                ("notes/fine.md", format!("![]({base}photo)\n").as_str()),
                ("daily/2026-07-04.md", one.as_str()),
            ],
        );
        write_folder(
            root.path(),
            &[
                ("notes/renamed.md", "Mine\n"),
                ("daily/2026-07-04.md", "Mine\n"),
            ],
        );
        let expected = vec![
            missing("notes/renamed-2.md", &base, &["gone-1", "gone-2"]),
            missing("daily/2026-07-04.md", &base, &["gone-1"]),
            missing("notes/new.md", &base, &["gone-1"]),
        ];

        let first = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(first.failed_asset_downloads, 2);
        assert_eq!(first.notes_missing_assets, expected);

        // A second try leaves the notes alone but still lists them.
        let second = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();

        assert_eq!(second.skipped_files, 4);
        assert_eq!(second.notes_missing_assets, expected);
    }

    fn fetch_missing_from(
        root: &Path,
        paths: &[&str],
        prefix: &str,
    ) -> AppResult<MissingAssetsSummary> {
        let paths = paths.iter().map(|path| (*path).to_string()).collect();
        let prepared = prepare_missing_assets_from(root, paths, &[prefix])?;
        let downloads = block_on(prepared.assets.download(
            "Reflect/test",
            no_cancel(),
            no_progress(),
        ))?;
        finalize_missing_assets(root, prepared, downloads, |_, _| {})
    }

    /// The user can edit, rename and delete notes before trying again.
    #[test]
    fn missing_assets_are_filled_into_the_notes_as_they_are_now() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|path, _| path == "/gone");
        write_folder(
            root.path(),
            &[
                (
                    "notes/kitchen.md",
                    &format!("# Kitchen\n\nMine\n\n![]({base}photo)\n\n![]({base}gone)\n"),
                ),
                ("daily/2026-07-04.md", &format!("![]({base}photo)\n")),
                ("notes/cleaned.md", "I removed the link\n"),
            ],
        );

        let summary = fetch_missing_from(
            root.path(),
            &[
                "notes/kitchen.md",
                "daily/2026-07-04.md",
                "notes/cleaned.md",
                "notes/deleted.md",
            ],
            &base,
        )
        .unwrap();

        let read = |path: &str| fs::read_to_string(root.path().join(path)).unwrap();
        assert_eq!(
            read("notes/kitchen.md"),
            format!("# Kitchen\n\nMine\n\n![](assets/photo.png)\n\n![]({base}gone)\n")
        );
        assert_eq!(read("daily/2026-07-04.md"), "![](assets/photo.png)\n");
        assert_eq!(read("notes/cleaned.md"), "I removed the link\n");
        assert_eq!(fs::read_dir(root.path().join("notes")).unwrap().count(), 2);
        assert_eq!(
            summary,
            MissingAssetsSummary {
                downloaded_assets: 1,
                notes_missing_assets: vec![missing("notes/kitchen.md", &base, &["gone"])],
                notes_not_found: vec!["notes/deleted.md".to_string()],
                changed_paths: vec![
                    "assets/photo.png".to_string(),
                    "notes/kitchen.md".to_string(),
                    "daily/2026-07-04.md".to_string(),
                ],
            }
        );
    }

    /// Sync can change a note while its attachments download.
    #[test]
    fn missing_assets_include_a_link_added_meanwhile() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|_, _| false);
        write_folder(
            root.path(),
            &[("notes/a.md", &format!("![]({base}photo)\n"))],
        );
        let prepared =
            prepare_missing_assets_from(root.path(), vec!["notes/a.md".to_string()], &[&base])
                .unwrap();
        let downloads = block_on(prepared.assets.download(
            "Reflect/test",
            no_cancel(),
            no_progress(),
        ))
        .unwrap();
        fs::write(
            root.path().join("notes/a.md"),
            format!("![]({base}photo)\n\n![]({base}new)\n"),
        )
        .unwrap();

        let summary = finalize_missing_assets(root.path(), prepared, downloads, |_, _| {}).unwrap();

        assert_eq!(
            summary.notes_missing_assets,
            vec![missing("notes/a.md", &base, &["new"])]
        );
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            format!("![](assets/photo.png)\n\n![]({base}new)\n")
        );
    }

    /// A note that cannot be read must not look like one with nothing missing.
    #[test]
    fn only_a_missing_or_binary_note_reads_as_none() {
        let root = tempdir().unwrap();
        fs::create_dir_all(root.path().join("notes/folder.md")).unwrap();
        fs::write(root.path().join("notes/binary.md"), [0xff, 0xfe]).unwrap();

        assert_eq!(read_note(root.path(), "notes/gone.md").unwrap(), None);
        assert_eq!(read_note(root.path(), "notes/binary.md").unwrap(), None);
        assert!(read_note(root.path(), "notes/folder.md").is_err());
    }

    #[test]
    fn missing_assets_outside_the_graph_are_refused() {
        let root = tempdir().unwrap();
        assert!(fetch_missing_from(root.path(), &["../secret.md"], "http://127.0.0.1/").is_err());
    }

    #[test]
    fn missing_assets_change_nothing_while_offline() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|_, _| true);
        let note = format!("![]({base}photo)\n");
        write_folder(root.path(), &[("notes/a.md", &note)]);

        let result = fetch_missing_from(root.path(), &["notes/a.md"], &base);

        assert!(matches!(result, Err(AppError::Network { .. })));
        assert_eq!(
            fs::read_to_string(root.path().join("notes/a.md")).unwrap(),
            note
        );
        assert!(!root.path().join("assets").exists());
    }

    #[test]
    fn connection_lost_midway_aborts_before_any_write() {
        let root = tempdir().unwrap();
        let base = serve_dropping(|path, _| path != "/photo");
        let zip_path = root.path().join("export.zip");
        // Downloads run from the last link to the first, so the photo succeeds.
        let markdown = (0..import_assets::MAX_FAILURES_IN_A_ROW + 6)
            .map(|index| format!("![]({base}lost-{index})\n"))
            .chain([format!("![]({base}photo)\n")])
            .collect::<String>();
        write_zip(&zip_path, &[("notes/a.md", markdown.as_str())]);

        let result = import_zip_downloading_from(root.path(), &zip_path, &base);

        assert!(matches!(result.unwrap_err(), AppError::Network { .. }));
        assert!(!root.path().join("notes/a.md").exists());
        assert!(!root.path().join("assets").exists());
    }

    /// A request that fails for good is not an answer from the host.
    #[test]
    fn redirect_loops_abort_when_nothing_downloads() {
        let root = tempdir().unwrap();
        let looping: (&str, &str, &str, &[u8]) = ("/loop", "302 Found", "Location: /loop\r\n", b"");
        let base = serve(vec![looping], usize::MAX);
        let zip_path = root.path().join("export.zip");
        write_zip(
            &zip_path,
            &[("notes/a.md", format!("![]({base}loop)\n").as_str())],
        );

        let result = import_zip_downloading_from(root.path(), &zip_path, &base);

        assert!(matches!(result.unwrap_err(), AppError::Network { .. }));
        assert!(!root.path().join("notes/a.md").exists());
    }

    /// A download that never finishes must not hold up a cancel or an abort.
    fn assert_stops_despite_a_stalled_download(broken_links: usize, cancel: bool) {
        let root = tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let mut stalled = Vec::new();
            while let Ok((stream, _)) = listener.accept() {
                let mut reader = BufReader::new(stream);
                let mut request_line = String::new();
                let _ = reader.read_line(&mut request_line);
                if request_line.contains("/stalled") {
                    stalled.push(reader);
                }
            }
        });
        let zip_path = root.path().join("export.zip");
        // Downloads run from the last link to the first.
        let markdown = (0..broken_links)
            .map(|index| format!("![]({base}broken-{index})\n"))
            .chain([format!("![]({base}stalled)\n")])
            .collect::<String>();
        write_zip(&zip_path, &[("notes/a.md", markdown.as_str())]);
        let prepared = prepare_import_from(root.path(), &zip_path, &[&base]).unwrap();
        let cancelled = no_cancel();
        if cancel {
            let cancelled = Arc::clone(&cancelled);
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(200));
                cancelled.store(true, Ordering::SeqCst);
            });
        }

        let started = std::time::Instant::now();
        let result = block_on(
            prepared
                .assets
                .download("Reflect/test", cancelled, no_progress()),
        );

        assert!(result.is_err());
        // The stalled request alone would take the 60-second read timeout.
        assert!(started.elapsed() < std::time::Duration::from_secs(20));
    }

    #[test]
    fn cancel_does_not_wait_for_a_stalled_download() {
        assert_stops_despite_a_stalled_download(0, true);
    }

    #[test]
    fn outage_abort_does_not_wait_for_a_stalled_download() {
        assert_stops_despite_a_stalled_download(import_assets::MAX_FAILURES_IN_A_ROW, false);
    }

    #[test]
    fn unreachable_asset_host_aborts_before_any_write() {
        let root = tempdir().unwrap();
        // Bind then drop, so the port refuses connections.
        let dead = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", dead.local_addr().unwrap());
        drop(dead);
        let zip_path = root.path().join("export.zip");
        let markdown = format!("![]({base}photo?alt=media\\&token=t)\n");
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);

        let result = import_zip_downloading_from(root.path(), &zip_path, &base);

        match result.unwrap_err() {
            // The dialog shows this message, and the URL holds an access key.
            AppError::Network { message } => assert!(!message.contains("http"), "{message}"),
            other => panic!("expected a network error, got {other:?}"),
        }
        assert!(!root.path().join("daily/2026-07-04.md").exists());
    }

    #[test]
    fn reimporting_the_same_export_reuses_downloaded_assets() {
        let root = tempdir().unwrap();
        let base = serve(
            vec![(
                "/photo?alt=media&token=t",
                "200 OK",
                "Content-Type: image/png\r\nContent-Disposition: inline; filename=\"pic.png\"\r\n",
                b"png bytes",
            )],
            2,
        );
        let zip_path = root.path().join("export.zip");
        let markdown = format!("![]({base}photo?alt=media\\&token=t)\n");
        write_zip(&zip_path, &[("daily/2026-07-04.md", markdown.as_str())]);

        let first = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();
        assert_eq!(first.imported_files, 1);
        assert_eq!(first.downloaded_assets, 1);

        let second = import_zip_downloading_from(root.path(), &zip_path, &base).unwrap();
        assert_eq!(second.imported_files, 0);
        assert_eq!(second.skipped_files, 1);
        assert_eq!(second.downloaded_assets, 1);
        assert!(second.changed_paths.is_empty());
        assert!(!root.path().join("assets/pic-2.png").exists());
    }

    #[test]
    fn wrapper_prefix_ignores_root_metadata_noise() {
        assert_eq!(
            wrapper_prefix(&[
                ".DS_Store".to_string(),
                ".gitignore".to_string(),
                "export/notes/a.md".to_string()
            ]),
            Some("export".to_string())
        );
        assert_eq!(
            wrapper_prefix(&["notes/a.md".to_string(), "daily/2026-07-04.md".to_string()]),
            None
        );
    }
}
