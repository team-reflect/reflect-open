//! The open index session: its connections, its generation, and every write
//! gated on that generation.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, Transaction};

use reflect_types::{
    AppError, AppResult, ChatConversation, ChatMessageRow, ChunkHash, EmbeddedChunk, FileMeta,
    IndexCommit, IndexTouch, IndexedNote, MovedNoteAddress, NoteMoveRequest, ReconcileScan,
};

use crate::chat_write;
#[cfg(any(feature = "native", test))]
use crate::connections::{is_corrupt, reset_corrupt};
use crate::embed_write;
use crate::read::embed::EmbeddingSource;
use crate::scan;
use crate::visit_write;
use crate::write;

/// Where a session gets its connections when it opens a root.
pub trait IndexConnections {
    /// The migrated writer.
    fn open_writer(&self, root: &Path) -> AppResult<Connection>;

    /// A second connection for queries, opened after the writer created and
    /// migrated the file. `None` means the host has one connection: queries
    /// then run on the writer.
    fn open_reader(&self, root: &Path) -> AppResult<Option<Connection>>;
}

/// Whether a generation-gated write reached the database.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Applied {
    Committed,
    /// The generation was stale, so nothing was written. A superseded pass
    /// must not write the newly opened index.
    Stale,
}

/// The open index connection plus its monotonic generation, kept **under one
/// lock** so they swap atomically. [`IndexSession::open`] bumps the generation
/// and rebinds the connection together; a write carries the generation it was
/// issued for and writes nothing if it is stale. Because the check and the connection
/// are read under the same lock, a write can never see a fresh generation with
/// a stale connection (or vice versa).
#[derive(Default)]
struct WriterInner {
    generation: u64,
    conn: Option<Connection>,
    /// The graph root this generation's index was opened for. Reconcile scans
    /// list *this* root, never the caller's current one: with async callers
    /// there is no ordering between a graph switch and a queued scan, so the
    /// scan could otherwise walk a freshly swapped root and diff another
    /// graph's files against this index.
    root: Option<PathBuf>,
    /// [`IndexSession::repair`] already ran for this generation.
    repaired: bool,
}

/// The query reader: a second, **read-only** connection under its own lock,
/// so a long FTS scan never contends with a write. Under WAL the reader sees
/// the last committed state. It is rebound (with its own generation copy, so
/// the pair swaps atomically for readers of *this* lock) while the writer lock
/// is held; lock order is always writer then reader.
#[derive(Default)]
struct ReaderInner {
    generation: u64,
    conn: Option<Connection>,
    /// The host supplied no reader, so queries take the writer lock instead.
    on_writer: bool,
}

/// The active graph's index (the connections are `None` until [`open`]).
///
/// [`open`]: IndexSession::open
#[derive(Default)]
pub struct IndexSession {
    writer: Mutex<WriterInner>,
    reader: Mutex<ReaderInner>,
    /// The number of index write transactions this session committed, over
    /// every open and every index file. It only grows.
    commit_seq: AtomicU64,
}

impl IndexSession {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock_writer(&self) -> AppResult<MutexGuard<'_, WriterInner>> {
        self.writer.lock().map_err(|err| {
            // A poisoned lock means a caller panicked while holding it; the
            // panic itself is the bug, this names the blast radius.
            tracing::error!(?err, "index state lock poisoned by an earlier panic");
            AppError::io("index state lock poisoned")
        })
    }

    fn lock_reader(&self) -> AppResult<MutexGuard<'_, ReaderInner>> {
        self.reader.lock().map_err(|err| {
            tracing::error!(?err, "index read lock poisoned by an earlier panic");
            AppError::io("index read lock poisoned")
        })
    }

    /// Open and migrate the index under `root`. Returns the new generation,
    /// which every write must echo back. The generation bump and the
    /// connection rebind happen under one lock, atomically.
    pub fn open(&self, root: &Path, connections: &dyn IndexConnections) -> AppResult<u64> {
        let mut writer = self.lock_writer()?;
        writer.generation += 1;
        // Drop the old connections before opening; if an open fails we return
        // with `conn = None` (reads then error) rather than a stale
        // connection. The root is rebound with the writer, under the same
        // lock, so a generation can never pair with another graph's root.
        writer.conn = None;
        writer.root = None;
        writer.repaired = false;
        {
            let mut reader = self.lock_reader()?;
            reader.conn = None;
        }
        writer.conn = Some(connections.open_writer(root)?);
        let mut reader = self.lock_reader()?;
        let read_conn = match connections.open_reader(root) {
            Ok(conn) => conn,
            Err(err) => {
                // A half-open session (writer bound, no reader) must not
                // survive: drop the writer too, so `current_generation` answers
                // `None` and a write for the bumped generation reports
                // `no_graph` instead of landing in an index nobody can read.
                writer.conn = None;
                return Err(err);
            }
        };
        reader.on_writer = read_conn.is_none();
        reader.conn = read_conn;
        reader.generation = writer.generation;
        writer.root = Some(root.to_path_buf());
        Ok(writer.generation)
    }

    /// The open session's generation as a pure read, or `None` when no index
    /// is open. Adopting a session through this must never rebind the
    /// connection or bump the generation the way [`open`] does.
    ///
    /// [`open`]: IndexSession::open
    pub fn current_generation(&self) -> AppResult<Option<u64>> {
        let writer = self.lock_writer()?;
        Ok(writer.conn.is_some().then_some(writer.generation))
    }

    /// The reader's generation, to pin a query issued now against the session
    /// it runs on later (see [`read`]).
    ///
    /// [`read`]: IndexSession::read
    pub fn read_generation(&self) -> AppResult<u64> {
        Ok(self.lock_reader()?.generation)
    }

    /// The root this generation's index was opened for, or `None` when the
    /// generation is stale or no index is open.
    pub fn root_for_generation(&self, generation: u64) -> AppResult<Option<PathBuf>> {
        let writer = self.lock_writer()?;
        if writer.generation != generation {
            return Ok(None);
        }
        Ok(Some(writer.root.clone().ok_or_else(AppError::no_graph)?))
    }

    /// Run `body` on the writer when `generation` is current.
    fn write<T>(
        &self,
        generation: u64,
        body: impl FnOnce(&mut Connection) -> AppResult<T>,
    ) -> AppResult<Option<T>> {
        let mut writer = self.lock_writer()?;
        if writer.generation != generation {
            return Ok(None);
        }
        let conn = writer.conn.as_mut().ok_or_else(AppError::no_graph)?;
        body(conn).map(Some)
    }

    /// The commit sequence now. A read takes it before it queries, and a
    /// write returns it after it commits.
    pub fn commit_seq(&self) -> u64 {
        self.commit_seq.load(Ordering::SeqCst)
    }

    /// Count one committed index write and return the new commit sequence.
    /// The caller holds the writer lock.
    fn bump_commit_seq(&self) -> u64 {
        self.commit_seq.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Run `body` on `conn` in one transaction that counts as one index
    /// commit. Returns the commit sequence after it.
    fn commit_on(
        &self,
        conn: &mut Connection,
        body: impl FnOnce(&Transaction) -> AppResult<()>,
    ) -> AppResult<u64> {
        let tx = conn.transaction()?;
        body(&tx)?;
        tx.commit()?;
        Ok(self.bump_commit_seq())
    }

    /// One committed row-move transaction (the rename pipeline's halves).
    /// Returns the commit sequence after it.
    fn move_rows_on(
        &self,
        conn: &mut Connection,
        from: &str,
        to: &str,
        address: &MovedNoteAddress,
    ) -> AppResult<u64> {
        self.commit_on(conn, |tx| {
            // Child tables FK `notes(path)`; deferring lets the parent key move
            // first and the constraint re-check at commit, when the children have
            // followed.
            tx.execute_batch("PRAGMA defer_foreign_keys = ON;")?;
            write::move_note(tx, from, to, address)
        })
    }

    /// Run `body` on the writer in one transaction that counts as one index
    /// commit, when `generation` is current.
    fn commit(
        &self,
        generation: u64,
        body: impl FnOnce(&Transaction) -> AppResult<()>,
    ) -> AppResult<IndexCommit> {
        let seq = self.write(generation, |conn| self.commit_on(conn, body))?;
        Ok(IndexCommit { seq })
    }

    fn applied(outcome: AppResult<Option<()>>) -> AppResult<Applied> {
        outcome.map(|committed| match committed {
            Some(()) => Applied::Committed,
            None => Applied::Stale,
        })
    }

    /// Apply note projections in one transaction. One transaction plus cached
    /// statements keeps a full rebuild cheap; an empty batch commits a no-op
    /// transaction.
    pub fn apply(&self, generation: u64, notes: &[IndexedNote]) -> AppResult<IndexCommit> {
        self.commit(generation, |tx| {
            for note in notes {
                write::apply_note(tx, note)?;
            }
            Ok(())
        })
    }

    /// Remove a note (e.g. deleted on disk) from the index. This is the
    /// *genuine deletion* entry point, so embedding rows go too; `apply_note`'s
    /// internal remove must NOT do this (it runs on every upsert and would
    /// destroy the chunk hash-skip).
    pub fn remove(&self, generation: u64, path: &str) -> AppResult<IndexCommit> {
        // One transaction: a half-removed note (row gone, chunks left) would
        // let a later note at the same path surface stale chunk text in
        // semantic search until a re-embed.
        self.commit(generation, |tx| {
            write::remove_note(tx, path)?;
            embed_write::remove_chunks(tx, path)
        })
    }

    /// Move a note's projection rows **only** (the id-based reconcile, Plan
    /// 17): the file already lives at `to`. The rows move rather than being
    /// re-created so embedding vectors survive. Gated on the index generation
    /// like every other reconcile-path write.
    pub fn move_rows(
        &self,
        generation: u64,
        from: &str,
        to: &str,
        address: &MovedNoteAddress,
    ) -> AppResult<IndexCommit> {
        let seq = self.write(generation, |conn| {
            self.move_rows_on(conn, from, to, address)
        })?;
        Ok(IndexCommit { seq })
    }

    /// Move a note's rows and then let `rename` move the file (Plan 17): the
    /// rows migrate and **commit first**, then the file renames; a failed
    /// rename compensates with a reverse row-move. DB-first ordering is what
    /// makes a watcher echo benign: `remove(from)` finds no rows and
    /// `upsert(to)` re-applies an identical projection over the moved one.
    ///
    /// The rename must never run *inside* the transaction: a commit failing
    /// after the file moved would roll the rows back while the disk kept the
    /// new path. The caller gates this on the **graph** generation and holds
    /// the graph lock; here the only check is that this index was opened for
    /// `root`, so a move can never land in another graph's index.
    pub fn move_note(
        &self,
        root: &Path,
        request: &NoteMoveRequest,
        rename: impl FnOnce() -> AppResult<()>,
    ) -> AppResult<u64> {
        let mut writer = self.lock_writer()?;
        if writer.root.as_deref() != Some(root) {
            return Err(AppError::io(
                "the index is open for another graph; dropping the move",
            ));
        }
        let conn = writer.conn.as_mut().ok_or_else(AppError::no_graph)?;
        let seq = self.move_rows_on(conn, &request.from, &request.to, &request.to_address)?;
        if let Err(err) = rename() {
            // Compensate: the disk refused, so the rows go back. Best-effort:
            // a failed compensation must surface the *original* error, and
            // the reconcile heals any residue by id.
            if let Err(comp) =
                self.move_rows_on(conn, &request.to, &request.from, &request.from_address)
            {
                tracing::error!(
                    ?comp,
                    "rename compensation failed; reconcile will heal by id"
                );
            }
            return Err(err);
        }
        Ok(seq)
    }

    /// Compare the listed notes against the stored rows and return only what
    /// needs work. `files` is the walk of [`root_for_generation`]'s root, done
    /// by the caller **without** the index lock held; the generation is
    /// checked again here, so a graph switch mid-walk yields the empty scan.
    ///
    /// [`root_for_generation`]: IndexSession::root_for_generation
    pub fn reconcile_scan(
        &self,
        generation: u64,
        files: &[FileMeta],
        now_ms: u64,
    ) -> AppResult<ReconcileScan> {
        let writer = self.lock_writer()?;
        if writer.generation != generation {
            return Ok(ReconcileScan::default());
        }
        let conn = writer.conn.as_ref().ok_or_else(AppError::no_graph)?;
        scan::scan_reconcile(conn, files, now_ms)
    }

    /// Re-stamp stored mtimes for notes whose content already matches disk
    /// (the reconcile's hash-match skip). One transaction for the batch; a
    /// path whose row vanished in between updates nothing.
    pub fn touch(&self, generation: u64, entries: &[IndexTouch]) -> AppResult<IndexCommit> {
        self.commit(generation, |tx| {
            for entry in entries {
                write::touch_note(tx, &entry.path, entry.mtime)?;
            }
            Ok(())
        })
    }

    /// Upsert one `index_meta` key. The table is bookkeeping the TS policy
    /// layer owns, and [`clear`] deliberately preserves it, so a marker can
    /// outlive the rows it describes.
    ///
    /// [`clear`]: IndexSession::clear
    pub fn set_meta(&self, generation: u64, key: &str, value: &str) -> AppResult<Applied> {
        Self::applied(self.write(generation, |conn| write::set_meta(conn, key, value)))
    }

    /// Wipe all derived tables (the TS layer then re-applies every note). The
    /// `chat_*` and `note_visits` tables are deliberately untouched: they are
    /// durable, not a rebuildable projection. A corrupt file is reset to an
    /// empty index instead, and the durable tables are lost with it.
    pub fn clear(&self, generation: u64) -> AppResult<IndexCommit> {
        let seq = self.write(generation, |conn| {
            match self.commit_on(conn, |tx| write::clear_index(tx)) {
                #[cfg(any(feature = "native", test))]
                Err(err) if is_corrupt(&err) => {
                    reset_corrupt(conn, &err)?;
                    Ok(self.bump_commit_seq())
                }
                result => result,
            }
        })?;
        Ok(IndexCommit { seq })
    }

    /// Resets the index file of `generation` after `err` showed that it is
    /// corrupt. It tries at most once per [`open`], even when the reset fails:
    /// a repair never starts another open, so a file that stays corrupt cannot
    /// cycle through reset and rebuild. Returns whether it tried: a reset that
    /// fails part way can still leave an empty file, which needs a rebuild.
    ///
    /// [`open`]: IndexSession::open
    #[cfg(any(feature = "native", test))]
    pub fn repair(&self, generation: u64, err: &AppError) -> bool {
        let Ok(mut writer) = self.lock_writer() else {
            return false;
        };
        if writer.generation != generation || writer.repaired || !is_corrupt(err) {
            return false;
        }
        writer.repaired = true;
        let Some(conn) = writer.conn.as_mut() else {
            return false;
        };
        if let Err(reset_err) = reset_corrupt(conn, err) {
            tracing::error!(
                error = reset_err.message(),
                "resetting the corrupt index file failed"
            );
        }
        true
    }

    /// Upsert one chat message and its conversation row in a single
    /// transaction. Called at send time with the user half and again at settle
    /// with the full record, so a crash mid-stream keeps the user message.
    pub fn save_chat_message(
        &self,
        generation: u64,
        conversation: &ChatConversation,
        message: &ChatMessageRow,
    ) -> AppResult<Applied> {
        Self::applied(self.write(generation, |conn| {
            let tx = conn.transaction()?;
            chat_write::save_message(&tx, conversation, message)?;
            tx.commit()?;
            Ok(())
        }))
    }

    /// Delete a conversation and (via cascade) its messages.
    pub fn delete_chat_conversation(&self, generation: u64, id: &str) -> AppResult<Applied> {
        Self::applied(self.write(generation, |conn| chat_write::delete_conversation(conn, id)))
    }

    /// Record that this device opened the note at `path` at `visited_ms`.
    pub fn record_visit(&self, generation: u64, path: &str, visited_ms: i64) -> AppResult<Applied> {
        Self::applied(self.write(generation, |conn| {
            let tx = conn.transaction()?;
            visit_write::record(&tx, path, visited_ms)?;
            tx.commit()?;
            Ok(())
        }))
    }

    /// Replace a note's embedding chunk set (diff applied in one transaction).
    /// Unchanged chunks keep their vectors. An empty set drops every chunk.
    pub fn apply_embeddings(
        &self,
        generation: u64,
        path: &str,
        chunks: &[EmbeddedChunk],
    ) -> AppResult<Applied> {
        self.apply_embedding_chunks(generation, path, chunks, None)
    }

    /// Record which file revision headless chunks came from, so an independent
    /// writer can update text without implicitly certifying old passages.
    pub fn apply_embeddings_for_source(
        &self,
        generation: u64,
        path: &str,
        source: &EmbeddingSource,
        chunks: &[EmbeddedChunk],
    ) -> AppResult<Applied> {
        self.apply_embedding_chunks(generation, path, chunks, Some(source))
    }

    fn apply_embedding_chunks(
        &self,
        generation: u64,
        path: &str,
        chunks: &[EmbeddedChunk],
        source: Option<&EmbeddingSource>,
    ) -> AppResult<Applied> {
        Self::applied(self.write(generation, |conn| {
            let tx = conn.transaction()?;
            embed_write::apply_chunks(&tx, path, chunks)?;
            if let Some(source) = source {
                embed_write::set_embedding_source(&tx, path, source)?;
            }
            tx.commit()?;
            Ok(())
        }))
    }

    /// The hash and model of each stored embedding chunk of the note at
    /// `path`, read on the query connection at reader generation `requested`.
    pub fn embedding_chunk_hashes(&self, requested: u64, path: &str) -> AppResult<Vec<ChunkHash>> {
        self.read(requested, |conn| {
            crate::read::embed::chunk_hashes(conn, path)
        })
    }

    /// Run `body` on the query connection. `requested` is the reader
    /// generation the caller saw when the command was issued: a session
    /// rebound in between must error rather than answer with another graph's
    /// rows, because the frontend caches results under root-scoped keys.
    fn on_reader<T>(
        &self,
        requested: u64,
        body: impl FnOnce(&mut Connection) -> AppResult<T>,
    ) -> AppResult<T> {
        let mut reader = self.lock_reader()?;
        if reader.generation != requested {
            return Err(AppError::io("index reopened during query"));
        }
        if reader.on_writer {
            // Single-connection hosts: release the reader lock first, because
            // the lock order is writer then reader.
            drop(reader);
            let mut writer = self.lock_writer()?;
            if writer.generation != requested {
                return Err(AppError::io("index reopened during query"));
            }
            return body(writer.conn.as_mut().ok_or_else(AppError::no_graph)?);
        }
        body(reader.conn.as_mut().ok_or_else(AppError::no_graph)?)
    }

    /// Run the queries of one read command in one read transaction, so they
    /// all see the same committed state. `requested` is the reader generation
    /// of [`read_generation`] when the command was issued.
    ///
    /// [`read_generation`]: IndexSession::read_generation
    pub fn read<T>(
        &self,
        requested: u64,
        body: impl FnOnce(&Connection) -> AppResult<T>,
    ) -> AppResult<T> {
        self.on_reader(requested, |conn| {
            let tx = conn.transaction()?;
            body(&tx)
        })
    }
}
