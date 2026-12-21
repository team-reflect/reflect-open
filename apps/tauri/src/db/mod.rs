//! The SQLite index session the shell's other modules share.

use crate::error::AppResult;

pub use reflect_index::IndexSession as IndexState;

/// The open index session's generation as a pure read, or `None` when no
/// index is open.
pub(crate) fn current_generation(index: &IndexState) -> AppResult<Option<u64>> {
    index.current_generation()
}
