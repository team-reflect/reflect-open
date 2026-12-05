//! Mobile stand-in for the file watcher (Plan 19). iOS and Android have no
//! watcher: nothing else writes the app sandbox, and local writes notify the
//! frontend in-process (`emitFileChanges`). The commands stay registered so
//! the IPC surface is the same on every platform.
//!
//! Both commands succeed as no-ops. `graph-index.ts` awaits `watch_start`
//! between subscribing to index changes and going live, and an error would
//! tear down that subscription.

use reflect_types::AppResult;

use crate::Core;

/// Empty stand-in for the desktop watcher state, so [`Core`] holds the same
/// type name on every platform.
#[derive(Default)]
pub struct WatcherState {}

impl Core {
    /// No-op. On mobile, `index:changed` events come from in-process writes,
    /// not from the shell.
    pub fn watch_start(&self) -> AppResult<()> {
        Ok(())
    }

    /// No-op.
    pub fn watch_stop(&self) -> AppResult<()> {
        Ok(())
    }
}
