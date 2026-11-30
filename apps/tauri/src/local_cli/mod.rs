//! Local AI CLI capability (`claude`, `codex`, `gemini`) for macOS desktop.
//!
//! Rust owns only the native primitives: discovering installed CLIs and their
//! auth state (`local_cli_detect`), spawning an isolated streaming run
//! (`local_cli_run`), and cancelling an active run (`local_cli_cancel`).
//! Provider selection, prompt assembly, and fallback policy live in
//! `@reflect/core`.

#[cfg(target_os = "macos")]
mod detect;
#[cfg(target_os = "macos")]
mod path;
#[cfg(target_os = "macos")]
mod runner;

#[cfg(target_os = "macos")]
use std::collections::{HashMap, VecDeque};
#[cfg(target_os = "macos")]
use std::process::Stdio;
#[cfg(target_os = "macos")]
use std::sync::{Arc, Mutex};
#[cfg(target_os = "macos")]
use std::time::{Duration, Instant};

use reflect_types::{LocalCliRunRequest, LocalCliRunResult, LocalCliStatus};
use tauri::State;

#[cfg(not(target_os = "macos"))]
use crate::error::AppError;
use crate::error::AppResult;

#[cfg(target_os = "macos")]
const EARLY_CANCEL_TTL: Duration = Duration::from_secs(60);
#[cfg(target_os = "macos")]
const EARLY_CANCEL_CAP: usize = 128;

/// Synchronizes a spawned child's Unix process group ID between the runner
/// (which owns and reaps `Child`) and concurrent cancellation callers.
///
/// Signals are sent only while holding the inner mutex and finding `Some(pgid)`.
/// The runner clears the slot to `None` under the same mutex *before* reaping
/// the child with `wait()`. On Unix, an unreaped child (including a zombie)
/// retains its PID/PGID until reaped, so cancellation can never signal a
/// recycled PID.
#[cfg(target_os = "macos")]
#[derive(Default)]
pub(crate) struct ProcessGroupSlot {
    pgid: Mutex<Option<u32>>,
}

#[cfg(target_os = "macos")]
impl ProcessGroupSlot {
    pub(crate) fn set(&self, pgid: u32) {
        if pgid == 0 {
            return;
        }
        if let Ok(mut guard) = self.pgid.lock() {
            *guard = Some(pgid);
        }
    }

    /// Sends `SIGTERM` to the process group if it has not yet been disarmed for
    /// reaping.
    pub(crate) fn signal_terminate(&self) {
        if let Ok(guard) = self.pgid.lock()
            && let Some(pgid) = *guard
        {
            signal_process_group(pgid, "-TERM");
        }
    }

    /// Disarms the slot before reaping `child.wait()`, returning the previous
    /// PGID if it was still armed.
    pub(crate) fn disarm(&self) -> Option<u32> {
        self.pgid.lock().ok().and_then(|mut guard| guard.take())
    }
}

#[cfg(target_os = "macos")]
struct ActiveRun {
    cancel_tx: tokio::sync::watch::Sender<bool>,
    pgid: Arc<ProcessGroupSlot>,
}

#[cfg(target_os = "macos")]
#[derive(Default)]
struct RegistryState {
    active: HashMap<String, ActiveRun>,
    /// Bounded tombstones for `local_cli_cancel` calls that arrive before the
    /// corresponding `local_cli_run` finishes deserializing and registers.
    early_cancels: VecDeque<(String, Instant)>,
}

#[cfg(target_os = "macos")]
impl RegistryState {
    fn prune_early_cancels(&mut self, now: Instant) {
        while let Some((_, recorded_at)) = self.early_cancels.front() {
            if now.saturating_duration_since(*recorded_at) >= EARLY_CANCEL_TTL {
                self.early_cancels.pop_front();
            } else {
                break;
            }
        }
        while self.early_cancels.len() > EARLY_CANCEL_CAP {
            self.early_cancels.pop_front();
        }
    }

    fn take_early_cancel(&mut self, request_id: &str, now: Instant) -> bool {
        self.prune_early_cancels(now);
        if let Some(pos) = self
            .early_cancels
            .iter()
            .position(|(id, _)| id == request_id)
        {
            self.early_cancels.remove(pos);
            true
        } else {
            false
        }
    }

    fn record_early_cancel(&mut self, request_id: &str, now: Instant) {
        self.prune_early_cancels(now);
        if let Some(pos) = self
            .early_cancels
            .iter()
            .position(|(id, _)| id == request_id)
        {
            self.early_cancels.remove(pos);
        }
        self.early_cancels.push_back((request_id.to_owned(), now));
        while self.early_cancels.len() > EARLY_CANCEL_CAP {
            self.early_cancels.pop_front();
        }
    }
}

/// Managed Tauri state tracking in-flight local AI CLI subprocesses by
/// `request_id` so `local_cli_cancel` can kill their Unix process group.
#[derive(Default)]
pub struct LocalCliRegistry {
    #[cfg(target_os = "macos")]
    state: Mutex<RegistryState>,
}

#[cfg(target_os = "macos")]
impl LocalCliRegistry {
    pub(crate) fn register(
        &self,
        request_id: &str,
    ) -> (tokio::sync::watch::Receiver<bool>, Arc<ProcessGroupSlot>) {
        let pgid = Arc::new(ProcessGroupSlot::default());
        let mut previous_run: Option<ActiveRun> = None;
        let result = if let Ok(mut guard) = self.state.lock() {
            let now = Instant::now();
            if guard.take_early_cancel(request_id, now) {
                let (_cancel_tx, cancel_rx) = tokio::sync::watch::channel(true);
                (cancel_rx, pgid)
            } else {
                let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
                previous_run = guard.active.insert(
                    request_id.to_owned(),
                    ActiveRun {
                        cancel_tx,
                        pgid: Arc::clone(&pgid),
                    },
                );
                (cancel_rx, pgid)
            }
        } else {
            let (_cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
            (cancel_rx, pgid)
        };

        if let Some(previous) = previous_run {
            let _ = previous.cancel_tx.send(true);
            previous.pgid.signal_terminate();
        }
        result
    }

    pub(crate) fn cancel(&self, request_id: &str) {
        let handle = if let Ok(mut guard) = self.state.lock() {
            if let Some(run) = guard.active.remove(request_id) {
                Some(run)
            } else {
                guard.record_early_cancel(request_id, Instant::now());
                None
            }
        } else {
            None
        };
        if let Some(run) = handle {
            let _ = run.cancel_tx.send(true);
            run.pgid.signal_terminate();
        }
    }

    pub(crate) fn remove(&self, request_id: &str) {
        if let Ok(mut guard) = self.state.lock() {
            guard.active.remove(request_id);
        }
    }
}

/// Sends `signal` (e.g. `"-TERM"` or `"-KILL"`) to the entire Unix process
/// group `pgid`.
#[cfg(target_os = "macos")]
pub(crate) fn signal_process_group(pgid: u32, signal: &str) {
    if pgid == 0 {
        return;
    }
    let _ = std::process::Command::new("/bin/kill")
        .args([signal, &format!("-{pgid}")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Sends `SIGKILL` to the entire Unix process group `pgid`.
#[cfg(target_os = "macos")]
pub(crate) fn kill_process_group(pgid: u32) {
    signal_process_group(pgid, "-KILL");
}

/// Command: detect locally installed AI CLIs and their authentication status.
#[tauri::command]
pub async fn local_cli_detect() -> AppResult<Vec<LocalCliStatus>> {
    #[cfg(target_os = "macos")]
    {
        Ok(detect::detect_all().await)
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(Vec::new())
    }
}

/// Command: run one streaming prompt against a local AI CLI, emitting
/// `LocalCliStreamEvent`s on `"local-cli:event"`.
#[tauri::command]
pub async fn local_cli_run(
    app: tauri::AppHandle,
    registry: State<'_, LocalCliRegistry>,
    request: LocalCliRunRequest,
) -> AppResult<LocalCliRunResult> {
    #[cfg(target_os = "macos")]
    {
        runner::run(&app, &registry, request).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, registry, request);
        Err(AppError::Parse {
            message: "Local AI CLIs are only supported on macOS".into(),
        })
    }
}

/// Command: cancel an in-flight `local_cli_run` by `request_id`.
#[tauri::command]
pub async fn local_cli_cancel(
    registry: State<'_, LocalCliRegistry>,
    request_id: String,
) -> AppResult<()> {
    #[cfg(target_os = "macos")]
    {
        registry.cancel(&request_id);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (registry, request_id);
        Ok(())
    }
}
