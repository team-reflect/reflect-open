//! Git backup/sync primitives (Plan 12) with no Tauri in them.
//!
//! Rust owns the *capabilities* — init/adopt, commit, fetch, merge, push, repack —
//! while the sync **policy** (debounce cadence, retry loop, product states,
//! GitHub specifics) lives in `@reflect/core` `sync/`. Nothing here is
//! GitHub-specific: remotes are URLs, and an HTTPS sign-in arrives per call
//! as a [`GitCredential`] presented through a callback (never embedded in
//! the URL, so never on disk).
//!
//! Every operation takes the graph root and runs on the caller's thread:
//! network fetches and pushes take seconds, so the shell runs them on a
//! blocking pool, and pins the root to the graph generation the frontend
//! received when it opened the graph. [`run_with_lock_retry`] wraps an
//! operation with the one retry after clearing a stale `.lock` file.

mod commit;
mod commit_message;
#[cfg(test)]
mod fault;
mod history;
mod locks;
mod maintenance;
mod merge;
mod remote;
mod repo;
#[cfg(test)]
mod test_support;
#[cfg(test)]
mod tests;

use std::path::Path;

pub use maintenance::{Repack, configure_libgit2, maintain};

use reflect_types::{
    AppResult, CommitOutcome, GitCredential, GitStatus, NoteHistoryPage, PullOutcome, PushOutcome,
    RemoteDelta, RemoteTip,
};

/// How long a Git transport waits to open a connection to a remote.
const CONNECT_TIMEOUT_MS: i32 = 10_000;

/// How long one read or write on a remote connection may make no progress.
/// It bounds a stall, not a whole transfer.
const IO_TIMEOUT_MS: i32 = 30_000;

/// `CONNECT_TIMEOUT_MS` for the HTTPS transport on a phone. It also covers
/// the TLS handshake.
#[cfg(any(target_os = "android", target_os = "ios"))]
const MOBILE_CONNECT_TIMEOUT_MS: i32 = 30_000;

/// `IO_TIMEOUT_MS` for the HTTPS transport on a phone.
#[cfg(any(target_os = "android", target_os = "ios"))]
const MOBILE_IO_TIMEOUT_MS: i32 = 120_000;

/// Set libgit2's network timeouts for the process. They bound the transports
/// of libgit2 itself; on Unix the agent of `register_transports` bounds
/// HTTPS. Without them a stalled connection, or a socket that died while iOS
/// suspended the app, blocks a fetch or push (and the sync engine's single
/// flight behind it) for minutes. libgit2 has no per-call timeout: these
/// process-wide options are its only one. Calls after the first do nothing.
///
/// # Safety
///
/// It writes libgit2 globals without synchronization (see
/// `git2::opts::set_server_timeout_in_milliseconds`). Call it at startup,
/// before any other thread runs a libgit2 operation.
pub unsafe fn set_network_timeouts() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        // SAFETY: the caller guarantees no concurrent libgit2 use.
        let set = unsafe {
            git2::opts::set_server_connect_timeout_in_milliseconds(CONNECT_TIMEOUT_MS)
                .and_then(|()| git2::opts::set_server_timeout_in_milliseconds(IO_TIMEOUT_MS))
        };
        if let Err(err) = set {
            tracing::warn!("setting git network timeouts failed: {err}");
        }
    });
}

/// Sends Git over HTTP through `git2-rustls`, with rustls and the certificate
/// verifier of the system, and on desktop Unix over SSH through the `ssh`
/// program of the system. Calls after the first do nothing.
///
/// # Errors
///
/// Fails when libgit2 refuses the transport, on every call.
///
/// # Safety
///
/// No other thread runs a libgit2 operation during the call.
#[cfg(unix)]
pub unsafe fn register_transports() -> Result<(), String> {
    use std::sync::OnceLock;
    use std::time::Duration;

    use ureq::tls::{RootCerts, TlsConfig};

    // A phone network stalls longer than a desktop one.
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let (connect_ms, io_ms) = (MOBILE_CONNECT_TIMEOUT_MS, MOBILE_IO_TIMEOUT_MS);
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let (connect_ms, io_ms) = (CONNECT_TIMEOUT_MS, IO_TIMEOUT_MS);
    let connect = Duration::from_millis(connect_ms.unsigned_abs().into());
    let io = Duration::from_millis(io_ms.unsigned_abs().into());

    static REGISTERED: OnceLock<Result<(), String>> = OnceLock::new();
    let registered = REGISTERED.get_or_init(|| {
        // An installed provider stays.
        #[expect(
            deprecated,
            reason = "TODO: remove ring. rustls deprecated the ring provider for lacking post-quantum key exchange https://github.com/rustls/rustls/pull/3487"
        )]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let tls = TlsConfig::builder()
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let agent = ureq::Agent::config_builder()
            .tls_config(tls)
            .timeout_resolve(Some(connect))
            .timeout_connect(Some(connect))
            .timeout_per_read(Some(io))
            .timeout_per_write(Some(io))
            .build()
            .new_agent();
        // SAFETY: the caller keeps other threads out of libgit2.
        unsafe { git2_rustls::register(agent) }
            .map_err(|error| format!("Git has no HTTP transport: {error}"))?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let ssh = git2_ssh::Config {
                program: if cfg!(target_os = "macos") {
                    // A GUI app gets a short `PATH`, and the system client
                    // reads the keychain.
                    "/usr/bin/ssh".into()
                } else {
                    "ssh".into()
                },
                extra_args: Vec::new(),
                connect_timeout: connect,
                idle_timeout: io,
            };
            // SAFETY: as above. The desktop apps are Rust binaries, which
            // ignore `SIGPIPE`.
            unsafe { git2_ssh::register(ssh) }
                .map_err(|error| format!("Git has no SSH transport: {error}"))?;
        }
        Ok(())
    });
    registered.clone()
}

/// GitHub rejects files over 100 MB, failing the whole push; stop just under.
pub const MAX_FILE_BYTES: u64 = 95 * 1024 * 1024;

pub fn status(root: &Path) -> AppResult<GitStatus> {
    maintenance::with_object_read(root, || read_status(root))
}

/// A page of the revisions of the note at `path`, newest first. Outside the
/// graph lock, so it holds the object-read guard against a concurrent repack.
pub fn note_history(
    root: &Path,
    path: &str,
    after: Option<&str>,
    limit: usize,
) -> AppResult<NoteHistoryPage> {
    maintenance::with_object_read(root, || history::note_history(root, path, after, limit))
}

/// The text of the note at `path` in `revision`. Outside the graph lock, so it
/// holds the object-read guard against a concurrent repack.
pub fn note_at_revision(root: &Path, revision: &str, path: &str) -> AppResult<String> {
    maintenance::with_object_read(root, || history::note_at_revision(root, revision, path))
}

fn read_status(root: &Path) -> AppResult<GitStatus> {
    if !root.join(".git").exists() {
        return Ok(GitStatus {
            initialized: false,
            branch: None,
            remote_url: None,
            ahead: 0,
            behind: 0,
        });
    }
    let repo = repo::open_existing(root)?;
    let branch = repo::current_branch(&repo).ok();
    let remote_url = repo
        .find_remote("origin")
        .ok()
        .and_then(|remote| remote.url().ok().map(str::to_string));
    let delta = remote::local_delta(&repo).unwrap_or(RemoteDelta {
        ahead: 0,
        behind: 0,
    });
    Ok(GitStatus {
        initialized: true,
        branch,
        remote_url,
        ahead: delta.ahead,
        behind: delta.behind,
    })
}

/// Stop backing this graph up: drop the `origin` remote. The repository and
/// its history stay intact (reconnecting re-adds a remote); the machine-level
/// GitHub credential is untouched — other graphs keep syncing.
pub fn disconnect(root: &Path) -> AppResult<GitStatus> {
    let repo = repo::open_existing(root)?;
    if repo.find_remote("origin").is_ok() {
        repo.remote_delete("origin")?;
    }
    drop(repo);
    status(root)
}

pub fn setup(
    root: &Path,
    remote_url: Option<String>,
    branch: Option<String>,
) -> AppResult<GitStatus> {
    let repo = repo::open_or_init(root)?;
    repo::ensure_gitignore_defaults(root)?;
    if let Some(url) = remote_url {
        if repo.find_remote("origin").is_ok() {
            repo.remote_set_url("origin", &url)?;
        } else {
            repo.remote("origin", &url)?;
        }
    }
    if let Some(branch) = branch {
        repo::align_branch(&repo, &branch)?;
    }
    drop(repo);
    status(root)
}

/// Commit local changes and merge the fetched remote branch under one graph
/// lock, so no write lands between the commit and the checkout.
pub fn pull_all(root: &Path, message: &str, max_file_bytes: u64) -> AppResult<PullOutcome> {
    reflect_graph_io::with_graph_lock(root, || {
        #[cfg(test)]
        fault::trip(fault::FaultPoint::BeforeCommit)?;
        let commit = commit::commit_locked(root, message, max_file_bytes)?;
        let skipped: Vec<String> = commit
            .skipped_large_files
            .iter()
            .map(|file| file.path.clone())
            .collect();
        let merge = merge::merge_locked(root, &skipped)?;
        let ahead = commit::ahead_of_remote(&repo::open_existing(root)?);
        Ok(PullOutcome {
            committed: commit.committed,
            ahead,
            skipped_large_files: commit.skipped_large_files,
            kind: merge.kind,
            review_paths: merge.review_paths,
            changed_files: merge.changed_files,
        })
    })
}

/// Run a git operation against `root`, retrying once after clearing a stale
/// `.lock` file (see `locks`).
pub fn run_with_lock_retry<T>(
    root: &Path,
    operation: impl Fn(&Path) -> AppResult<T>,
) -> AppResult<T> {
    locks::retry_after_stale_lock(root, || operation(root))
}

/// Clone a backup repository into `path` (restore on a fresh machine).
pub fn clone(url: &str, path: &Path, credential: Option<GitCredential>) -> AppResult<()> {
    remote::clone(url, path, credential)
}

/// Fetch `origin` and report ahead/behind for the current branch.
pub fn fetch(root: &Path, credential: Option<GitCredential>) -> AppResult<RemoteDelta> {
    maintenance::with_object_read(root, || remote::fetch(root, credential))
}

/// Read the remote tip of the current branch without fetching. `url` probes
/// a remote other than `origin`.
pub fn remote_head(
    root: &Path,
    url: Option<&str>,
    credential: Option<GitCredential>,
) -> AppResult<RemoteTip> {
    remote::remote_head(root, url, credential)
}

/// Push the current branch to `origin`; rejections come back as data.
pub fn push(root: &Path, credential: Option<GitCredential>) -> AppResult<PushOutcome> {
    maintenance::with_object_read(root, || remote::push(root, credential))
}

/// Commit every pending change (no-op when clean). See `commit_all` in `commit.rs`.
pub fn commit_all(root: &Path, message: &str, max_file_bytes: u64) -> AppResult<CommitOutcome> {
    commit::commit_all(root, message, max_file_bytes)
}
