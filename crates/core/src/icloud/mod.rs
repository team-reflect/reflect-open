//! iCloud Drive integration: storage roots, conflict detection and
//! resolution, and live change watching.
//!
//! - [`storage`]: container discovery, graph-dir resolution, and download
//!   nudges for `.icloud` placeholders.
//! - [`versions`]: the `NSFileVersion` surface: list a file's unresolved
//!   conflict versions, and mark them resolved once handled.
//! - [`sweep`]: run every conflicted note through the deterministic
//!   resolution ladder ([`reflect_graph_io::conflict::ladder`]), write conflict
//!   copies for other file types, fold creation-collision duplicates
//!   (`name 2.md`) back into their canonical file, and keep the shadow base
//!   advancing.
//! - [`watch`]: an `NSMetadataQuery` over the graph, iOS only. It is the
//!   only external change source there (no file watcher) and the conflict
//!   signal. Desktop relies on the `notify` watcher and sweeps instead.
//!
//! Like `contacts.rs`: real implementations on Apple targets, "no iCloud
//! here" stubs elsewhere, and commands registered on every platform so the
//! IPC surface never branches.

pub mod storage;
pub mod sweep;
pub mod versions;
pub mod watch;
