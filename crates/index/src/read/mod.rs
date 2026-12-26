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
pub(crate) mod embed;
pub(crate) mod mentions;
pub(crate) mod meta;
pub mod notes;
pub mod search;
pub(crate) mod stats;
pub(crate) mod suggest;
pub(crate) mod tags;
pub mod tasks;
pub(crate) mod visits;
pub mod wiki;
