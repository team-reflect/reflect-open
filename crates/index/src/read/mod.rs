//! The read queries of the index: plain functions over a [`Connection`]. The
//! public ones are those the `reflect` CLI also runs, on its own read-only
//! connection.
//! [`IndexSession::read`] runs each command's queries in one read
//! transaction.
//!
//! [`Connection`]: rusqlite::Connection
//! [`IndexSession::read`]: crate::IndexSession::read

pub(crate) mod assets;
pub(crate) mod backlinks;
pub(crate) mod chat;
pub(crate) mod daily;
/// Allows headless search to query vectors on its read-only connection.
pub mod embed;
pub(crate) mod lists;
pub(crate) mod meta;
pub use meta::meta;
pub mod notes;
pub mod search;
pub(crate) mod stats;
pub(crate) mod suggest;
pub mod tasks;
pub(crate) mod visits;
pub mod wiki;
