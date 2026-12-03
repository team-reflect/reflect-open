use std::collections::HashSet;
use std::sync::{Mutex, MutexGuard};

use tauri::{AppHandle, Emitter, Manager, State};

/// The event that asks every window to flush its dirty buffers.
pub const QUIT_REQUESTED_EVENT: &str = "app:quit-requested";

/// The event that reports a finished [`flush_windows`] request, with its id as the payload.
pub const WINDOWS_FLUSHED_EVENT: &str = "app:windows-flushed";

/// Quit-time flush handshake (the save pipeline's last line of defense).
///
/// macOS ⌘Q requests app termination without closing windows first, so the
/// frontend's close-requested flush never runs and a debounced note save
/// still inside its window would be lost. The run loop (lib.rs) defers that
/// exit, arms this state with the labels of the live webviews, and emits
/// `app:quit-requested`; **every** window flushes its own buffers and calls
/// `quit_confirm`, and settling the last owed label exits for real.
///
/// [`flush_windows`] runs the same handshake without exiting: the last
/// settle reports `app:windows-flushed`, so an update can restart or hand
/// over to its installer with every buffer on disk.
///
/// Obligations are tracked **per window label**, not as a counter: a window
/// that confirms and is then destroyed must count once, and a repeated ⌘Q's
/// re-confirmations must not double-spend one window's obligation while
/// another is still mid-flush.
#[derive(Default)]
pub struct QuitState {
    pending: Mutex<Pending>,
}

#[derive(Default)]
struct Pending {
    /// Labels of webviews still owing a flush confirmation; empty = no
    /// handshake in flight.
    labels: HashSet<String>,
    conclusion: Option<Conclusion>,
}

/// What settling the last owed window does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Conclusion {
    Exit,
    /// Emit [`WINDOWS_FLUSHED_EVENT`] with this request id.
    Flushed(String),
}

impl QuitState {
    fn lock(&self) -> MutexGuard<'_, Pending> {
        // The set is valid whatever a poisoning panic interrupted — recover
        // it rather than wedge the quit path forever.
        self.pending
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    /// Arm (or re-arm — a repeated ⌘Q restarts the handshake) a quit for `windows`.
    pub fn arm(&self, windows: impl IntoIterator<Item = String>) {
        self.arm_with(windows, Conclusion::Exit);
    }

    /// Arm a flush for `windows` that reports `request_id` instead of exiting.
    /// Returns false, arming nothing, while another handshake is in flight.
    pub fn arm_flush(&self, windows: impl IntoIterator<Item = String>, request_id: String) -> bool {
        if self.armed() {
            return false;
        }
        self.arm_with(windows, Conclusion::Flushed(request_id));
        true
    }

    fn arm_with(&self, windows: impl IntoIterator<Item = String>, conclusion: Conclusion) {
        let mut pending = self.lock();
        pending.labels.clear();
        pending.labels.extend(windows);
        pending.conclusion = Some(conclusion);
    }

    /// Whether a deferred quit is waiting on confirmations. Window creation
    /// checks this: a webview born mid-handshake would never join the
    /// pending set, and the armed windows' confirms would exit underneath it.
    pub fn armed(&self) -> bool {
        !self.lock().labels.is_empty()
    }

    /// Settle one window's obligation — its flush confirmed, or the window
    /// was destroyed and can no longer confirm. Returns the conclusion when
    /// it was the last one owed; idempotent per label, so a confirm followed
    /// by a destroy (or a re-⌘Q double confirm) can never spend two obligations.
    pub fn settle(&self, label: &str) -> Option<Conclusion> {
        let mut pending = self.lock();
        if pending.labels.remove(label) && pending.labels.is_empty() {
            pending.conclusion.take()
        } else {
            None
        }
    }
}

/// Runs what the last settle of a handshake owes.
pub fn conclude(app: &AppHandle, conclusion: Conclusion) {
    match conclusion {
        Conclusion::Exit => app.exit(0),
        Conclusion::Flushed(request_id) => {
            let _ = app.emit(WINDOWS_FLUSHED_EVENT, request_id);
        }
    }
}

/// Confirm a deferred quit for the calling window: its frontend has flushed.
/// Settling the last owed window concludes the handshake.
#[tauri::command]
pub fn quit_confirm(window: tauri::WebviewWindow, app: AppHandle, state: State<'_, QuitState>) {
    if let Some(conclusion) = state.settle(window.label()) {
        conclude(&app, conclusion);
    }
}

/// Ask every window to flush without quitting. `app:windows-flushed` carries
/// `request_id` once all have confirmed. Does nothing while another
/// handshake is in flight.
#[tauri::command]
pub fn flush_windows(request_id: String, app: AppHandle, state: State<'_, QuitState>) {
    let windows: Vec<String> = app.webview_windows().keys().cloned().collect();
    if state.arm_flush(windows, request_id) {
        let _ = app.emit(QUIT_REQUESTED_EVENT, ());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arms_per_window_and_concludes_on_the_last_settle() {
        let state = QuitState::default();
        state.arm(["main".into(), "note-a".into()]);
        assert_eq!(state.settle("main"), None); // one still owed
        assert_eq!(state.settle("note-a"), Some(Conclusion::Exit)); // last one: exit now
        assert_eq!(state.settle("main"), None); // handshake concluded — nothing owed
    }

    #[test]
    fn one_window_cannot_spend_two_obligations() {
        let state = QuitState::default();
        state.arm(["main".into(), "note-a".into()]);
        assert_eq!(state.settle("main"), None); // flush confirmed
        assert_eq!(state.settle("main"), None); // destroyed right after — still owed note-a
        assert_eq!(state.settle("note-a"), Some(Conclusion::Exit));
    }

    #[test]
    fn settling_without_an_armed_quit_is_inert() {
        let state = QuitState::default();
        assert_eq!(state.settle("main"), None);
    }

    #[test]
    fn unknown_labels_never_conclude_the_handshake() {
        let state = QuitState::default();
        state.arm(["main".into()]);
        assert_eq!(state.settle("note-b"), None); // not owed — e.g. opened after arming
        assert_eq!(state.settle("main"), Some(Conclusion::Exit));
    }

    #[test]
    fn rearming_restarts_the_handshake() {
        let state = QuitState::default();
        state.arm(["main".into(), "note-a".into()]);
        assert_eq!(state.settle("main"), None);
        state.arm(["main".into(), "note-a".into()]); // second ⌘Q
        assert_eq!(state.settle("main"), None); // re-confirm spends main's NEW obligation once
        assert_eq!(state.settle("note-a"), Some(Conclusion::Exit));
    }

    #[test]
    fn a_flush_reports_its_request_instead_of_exiting() {
        let state = QuitState::default();
        assert!(state.arm_flush(["main".into(), "note-a".into()], "r1".into()));
        assert_eq!(state.settle("main"), None);
        assert_eq!(
            state.settle("note-a"),
            Some(Conclusion::Flushed("r1".into()))
        );
        assert!(!state.armed());
    }

    #[test]
    fn a_flush_never_replaces_a_handshake_in_flight() {
        let state = QuitState::default();
        state.arm(["main".into()]);
        assert!(!state.arm_flush(["main".into()], "r1".into()));
        assert_eq!(state.settle("main"), Some(Conclusion::Exit));
    }

    #[test]
    fn a_quit_takes_over_a_flush_in_flight() {
        let state = QuitState::default();
        assert!(state.arm_flush(["main".into()], "r1".into()));
        state.arm(["main".into()]); // ⌘Q during the update flush
        assert_eq!(state.settle("main"), Some(Conclusion::Exit));
    }
}
