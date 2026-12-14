use std::sync::{Mutex, MutexGuard};

use tauri::{AppHandle, Emitter, State};

/// The event that asks the main window to flush its dirty buffers.
pub const QUIT_REQUESTED_EVENT: &str = "app:quit-requested";

/// The event that reports a finished [`flush_windows`] request.
const WINDOWS_FLUSHED_EVENT: &str = "app:windows-flushed";

/// Quit-time flush handshake (the save pipeline's last line of defense).
///
/// macOS ⌘Q requests app termination without closing windows first, so a
/// debounced note save still in the frontend would be lost. The run loop
/// (lib.rs) defers that exit, arms this state, and emits
/// `app:quit-requested`; the main window flushes every buffer and calls
/// `quit_confirm`, which exits for real.
///
/// [`flush_windows`] runs the same handshake without exiting: the settle
/// reports `app:windows-flushed`, so an update can restart or hand over to its
/// installer with every buffer on disk.
#[derive(Default)]
pub struct QuitState {
    pending: Mutex<Option<Conclusion>>,
}

/// What settling the handshake does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Conclusion {
    Exit,
    /// Emit [`WINDOWS_FLUSHED_EVENT`].
    Flushed,
}

impl QuitState {
    fn lock(&self) -> MutexGuard<'_, Option<Conclusion>> {
        self.pending
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    /// Arm a quit. Replaces a flush in flight.
    pub fn arm(&self) {
        *self.lock() = Some(Conclusion::Exit);
    }

    /// Arm a flush that reports instead of exiting. Returns false, arming
    /// nothing, while a quit is in flight.
    pub fn arm_flush(&self) -> bool {
        let mut pending = self.lock();
        if *pending == Some(Conclusion::Exit) {
            return false;
        }
        *pending = Some(Conclusion::Flushed);
        true
    }

    /// Whether a deferred quit is waiting on the main window's confirmation.
    pub fn armed(&self) -> bool {
        *self.lock() == Some(Conclusion::Exit)
    }

    /// Settle the handshake: the main window confirmed its flush, or it was
    /// destroyed and can no longer confirm. Returns the armed conclusion.
    pub fn settle(&self) -> Option<Conclusion> {
        self.lock().take()
    }
}

/// Runs what the settle of a handshake owes.
pub fn conclude(app: &AppHandle, conclusion: Conclusion) {
    match conclusion {
        Conclusion::Exit => app.exit(0),
        Conclusion::Flushed => {
            let _ = app.emit(WINDOWS_FLUSHED_EVENT, ());
        }
    }
}

/// Confirm a deferred quit or flush: the frontend has flushed.
#[tauri::command]
pub fn quit_confirm(app: AppHandle, state: State<'_, QuitState>) {
    if let Some(conclusion) = state.settle() {
        conclude(&app, conclusion);
    }
}

/// Ask the main window to flush without quitting: `app:windows-flushed`
/// follows once it has confirmed. Does nothing while a quit is in flight.
#[tauri::command]
pub fn flush_windows(app: AppHandle, state: State<'_, QuitState>) {
    if state.arm_flush() {
        let _ = app.emit(QUIT_REQUESTED_EVENT, ());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quit_concludes_once() {
        let state = QuitState::default();
        state.arm();
        assert!(state.armed());
        assert_eq!(state.settle(), Some(Conclusion::Exit));
        assert_eq!(state.settle(), None);
        assert!(!state.armed());
    }

    #[test]
    fn settling_without_an_armed_quit_is_inert() {
        let state = QuitState::default();
        assert_eq!(state.settle(), None);
    }

    #[test]
    fn a_flush_reports_instead_of_exiting() {
        let state = QuitState::default();
        assert!(state.arm_flush());
        assert!(!state.armed());
        assert_eq!(state.settle(), Some(Conclusion::Flushed));
    }

    #[test]
    fn a_flush_never_replaces_a_quit_in_flight() {
        let state = QuitState::default();
        state.arm();
        assert!(!state.arm_flush());
        assert_eq!(state.settle(), Some(Conclusion::Exit));
    }

    #[test]
    fn a_quit_takes_over_a_flush_in_flight() {
        let state = QuitState::default();
        assert!(state.arm_flush());
        state.arm();
        assert_eq!(state.settle(), Some(Conclusion::Exit));
    }
}
