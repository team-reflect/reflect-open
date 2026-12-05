//! The iCloud change watcher: an `NSMetadataQuery` over the graph (Plan 21
//! Phase 2). Mobile only.
//!
//! On iOS this query is the only external-change source (no file watcher), so
//! its snapshot diffs become the standard `index:changed` batches, and its
//! `HasUnresolvedConflicts` flags trigger a candidate-scoped sweep.
//!
//! Desktop never installs it (issue #1180). The `notify` watcher already
//! reports every iCloud write there, and CloudDocs gathers the app's entire
//! ubiquity container whatever the predicate says. That includes the
//! sync-excluded `.reflect/` and `.git/` trees
//! (`reflect_graph_io::io::mark_dir_local_only`), which carry no provider
//! identity: each fails with `NSFileProviderInternalErrorDomain 15` and every
//! retry reloads the whole item tree through `fileproviderd`, which can pin
//! it for as long as the app stays open. Predicate exclusions, `searchItems`,
//! and `.nosync` names do not change the gather scope (see
//! `docs/icloud-sync.md`). Desktop conflict handling rides the sweeps instead:
//! arrival-scoped after external writes, full on resume.
//!
//! Threading follows the platform contract: the query starts/stops on the
//! main thread (`MainThreadBound`), results arrive on a private
//! `NSOperationQueue`, and the handler diffs a plain Rust snapshot, so no
//! Objective-C state crosses threads.
//!
//! Items whose download status is not "current" are tracked but never
//! reported as upserts (the indexer would read a stub) or removes (eviction
//! is not deletion). When iCloud finishes a download, the next update round
//! reports the real upsert.
//!
//! Download nudges are changed-only: a placeholder is requested when this
//! device lacks its content (a new arrival, or a remote edit reaching an
//! evicted item), never because the OS evicted content already indexed,
//! which would fight Optimize Storage. Open-path catch-up is the reconcile's
//! targeted `icloud_request_downloads`.

use std::sync::Arc;

use reflect_types::AppResult;

use crate::Core;

impl Core {
    /// Command: watch the graph at `root` for iCloud changes. Snapshot diffs
    /// emit as `index:changed` batches, conflict paths as `icloud:conflicts`.
    /// Mobile only: the module docs explain why desktop never calls this.
    pub async fn icloud_watch_start(self: &Arc<Self>, root: String) -> AppResult<()> {
        // The query lists only the app's own ubiquity container, so for any
        // other root the empty view must read as "unknown", never "no
        // conflicts". Resolved off the main thread because the container API
        // can block on first use. A failed probe reads as "not authoritative"
        // (sweeps go full) instead of failing the start, because this watch is
        // the only external-change source on mobile.
        let authoritative = {
            let root = root.clone();
            self.spawn_blocking(move || Ok(query_covers_root(&root)))
                .await
                .unwrap_or(false)
        };
        platform::start(self, root, authoritative)
    }
}

/// Whether `root` lives inside the app's own ubiquity container. The lookup
/// creates nothing, so watching a graph kept elsewhere never creates the
/// container.
fn query_covers_root(root: &str) -> bool {
    match super::storage::ubiquity_documents_path() {
        Some(documents) => root_within(std::path::Path::new(root), &documents),
        None => false,
    }
}

/// Canonicalized prefix check, because iOS containers sit behind the `/var` →
/// `/private/var` symlink. A path that fails to canonicalize (not on disk)
/// compares as spelled.
fn root_within(root: &std::path::Path, documents: &std::path::Path) -> bool {
    fn canonical(path: &std::path::Path) -> std::path::PathBuf {
        std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
    }
    canonical(root).starts_with(canonical(documents))
}

#[cfg(test)]
mod coverage_tests {
    use super::root_within;

    #[test]
    fn resolves_symlinked_spellings_before_comparing() {
        let dir = tempfile::tempdir().unwrap();
        let documents = dir.path().join("container/Documents");
        std::fs::create_dir_all(documents.join("Graph")).unwrap();
        std::os::unix::fs::symlink(dir.path().join("container"), dir.path().join("alias")).unwrap();

        assert!(root_within(&documents.join("Graph"), &documents));
        // The same graph reached through a symlinked spelling still matches,
        // like the iOS `/var` → `/private/var` shape.
        assert!(root_within(
            &dir.path().join("alias/Documents/Graph"),
            &documents
        ));
        // A sibling outside the container never does.
        let elsewhere = dir.path().join("CloudDocs/Graph");
        std::fs::create_dir_all(&elsewhere).unwrap();
        assert!(!root_within(&elsewhere, &documents));
    }
}

impl Core {
    /// Command: stop the active watch (graph switch or shutdown). Idempotent.
    pub fn icloud_watch_stop(&self) -> AppResult<()> {
        platform::stop(self)
    }
}

/// The paths the live metadata query currently flags as carrying unresolved
/// conflict versions. `None` whenever the query cannot answer completely (no
/// watch installed, or the gather round has not seeded the view yet), which
/// means "check everything". The set is stale only in the harmless direction:
/// a just-resolved path lingers until its update round lands, while a new
/// conflict is in the set before its `icloud:conflicts` signal, because both
/// come from the same notification round.
pub(crate) fn conflicted_paths() -> Option<std::collections::HashSet<String>> {
    platform::conflicted_paths()
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod platform {
    use std::collections::{HashMap, HashSet};
    use std::ptr::NonNull;
    use std::sync::{Arc, LazyLock, Mutex, Weak};

    use block2::RcBlock;
    use dispatch2::MainThreadBound;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{MainThreadMarker, msg_send};
    use objc2_foundation::{
        NSArray, NSCopying, NSDate, NSMetadataItem, NSMetadataItemFSContentChangeDateKey,
        NSMetadataItemPathKey, NSMetadataQuery, NSMetadataQueryDidFinishGatheringNotification,
        NSMetadataQueryDidUpdateNotification, NSMetadataQueryUbiquitousDocumentsScope,
        NSMetadataQueryUpdateAddedItemsKey, NSMetadataQueryUpdateChangedItemsKey,
        NSMetadataQueryUpdateRemovedItemsKey, NSMetadataUbiquitousItemDownloadingStatusCurrent,
        NSMetadataUbiquitousItemDownloadingStatusKey,
        NSMetadataUbiquitousItemHasUnresolvedConflictsKey, NSNotification, NSNotificationCenter,
        NSNumber, NSOperationQueue, NSPredicate, NSString,
    };
    use reflect_types::{AppError, AppResult};

    use crate::Core;

    /// How long the query buckets live updates before delivering one
    /// `DidUpdate` notification. During a mass download files flip to current
    /// one by one, and each notification costs a JS `index:changed` round.
    /// The interval collapses a burst into a few batches while a Mac edit
    /// still appears quickly.
    const UPDATE_BATCHING_INTERVAL_S: f64 = 2.0;

    /// The live query plus everything that must stay alive (and on the main
    /// thread) with it.
    struct Watch {
        query: Retained<NSMetadataQuery>,
        /// Held so the delivery queue outlives the query.
        _queue: Retained<NSOperationQueue>,
        tokens: Vec<Retained<AnyObject>>,
    }

    /// The active watch, pinned to the main thread. `MainThreadBound` keeps
    /// the non-`Send` Objective-C handles sound inside a global.
    static ACTIVE: Mutex<Option<MainThreadBound<Watch>>> = Mutex::new(None);

    /// One tracked item's last-known sync state.
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum TrackedState {
        /// Bytes are local, at this content-change mtime (epoch ms).
        Local(u64),
        /// Listed but not downloaded (a placeholder, or an eviction). The
        /// content-change date is cloud metadata, present without local
        /// bytes, so a remote edit reaching an evicted item is
        /// distinguishable from the eviction itself.
        Evicted(Option<u64>),
    }

    /// Last reported state per graph-relative path. Plain Rust, so the
    /// delivery queue may touch it.
    static SNAPSHOT: LazyLock<Mutex<HashMap<String, TrackedState>>> =
        LazyLock::new(|| Mutex::new(HashMap::new()));

    /// The scoped sweep's candidate view: the paths the provider currently
    /// flags as carrying unresolved conflict versions, maintained by the
    /// same rounds that emit `icloud:conflicts`. Everything that decides
    /// whether the view may be trusted lives under one lock, so a reader never
    /// sees readiness from one watch and paths from another:
    ///
    /// - `epoch` pins the view to one install. A stale round (an old query's
    ///   gather completing after teardown or a newer install) folds into
    ///   nothing.
    /// - `authoritative` records whether the query's scope covers the watched
    ///   root (the app's own ubiquity container). For any other path the
    ///   empty view must read as "unknown", never "no conflicts".
    /// - `gathered` flips only when a full listing of this epoch lands;
    ///   before that the set is empty for the wrong reason.
    #[derive(Default)]
    struct ConflictView {
        epoch: u64,
        authoritative: bool,
        gathered: bool,
        paths: HashSet<String>,
    }

    /// The live [`ConflictView`]. Install epochs start at 1, so the default
    /// view (epoch 0) can never accept a round.
    static CONFLICT_VIEW: LazyLock<Mutex<ConflictView>> =
        LazyLock::new(|| Mutex::new(ConflictView::default()));

    /// Content-change date last download-requested, per graph-relative path.
    /// The OS treats repeat requests as no-ops, but issuing them per round
    /// costs quadratic `NSFileManager` calls across a large download. Each
    /// (path, date) is requested once; completion or removal from the listing
    /// clears the entry. The resume-path `icloud_download_pending` walk
    /// retries a stalled download, because it requests unconditionally.
    static NUDGED: LazyLock<Mutex<HashMap<String, Option<u64>>>> =
        LazyLock::new(|| Mutex::new(HashMap::new()));

    use reflect_types::events::EventName;
    use reflect_types::{ChangeKind, FileChange};

    /// Lifecycle epoch: every `start`/`stop` bumps it, and a queued install
    /// only proceeds when its epoch is still current. Commands run off the
    /// main thread while installs run on it, so a second `start` can slip in
    /// before the first install runs. Without the epoch, `stop` would find
    /// `ACTIVE` empty and the first query would leak, emitting events for the
    /// wrong graph root (dropping observer tokens does not deregister them).
    static EPOCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

    pub fn start(core: &Arc<Core>, root: String, authoritative: bool) -> AppResult<()> {
        use std::sync::atomic::Ordering;
        let epoch = EPOCH.fetch_add(1, Ordering::SeqCst) + 1;
        let handle = Arc::downgrade(core);
        core.host()
            .run_on_main(Box::new(move || {
                install(handle, root, authoritative, epoch)
            }))
            .map_err(|err| {
                AppError::io(format!(
                    "failed to reach the main thread: {}",
                    err.message()
                ))
            })
    }

    pub fn stop(core: &Core) -> AppResult<()> {
        use std::sync::atomic::Ordering;
        // Invalidate any queued-but-not-yet-run install…
        EPOCH.fetch_add(1, Ordering::SeqCst);
        // …and tear down whatever is live on the main thread, where installs
        // also run, so the two never interleave.
        core.host()
            .run_on_main(Box::new(move || {
                let mtm = MainThreadMarker::new().expect("run_on_main_thread is the main thread");
                teardown_active(mtm);
            }))
            .map_err(|err| {
                AppError::io(format!(
                    "failed to reach the main thread: {}",
                    err.message()
                ))
            })
    }

    /// Stop and deregister the live watch, if any. Running on the main thread
    /// serializes teardown against installs.
    fn teardown_active(mtm: MainThreadMarker) {
        // A stopped watch must answer "unknown", never "no conflicts".
        *CONFLICT_VIEW.lock().expect("conflict view lock") = ConflictView::default();
        let Some(bound) = ACTIVE.lock().expect("watch lock").take() else {
            return;
        };
        let watch = bound.into_inner(mtm);
        watch.query.stopQuery();
        let center = NSNotificationCenter::defaultCenter();
        for token in &watch.tokens {
            unsafe {
                let _: () = msg_send![&center, removeObserver: &**token];
            }
        }
    }

    /// The root plus its canonicalized twin, both slash-terminated. Spotlight
    /// reports real paths, and on iOS the container lives behind the `/var` →
    /// `/private/var` symlink. The trailing slash makes the predicate and the
    /// strip a path boundary: `…/Notes` never claims `…/Notes-old/…`.
    fn root_variants(root: &str) -> Vec<String> {
        let with_slash = |value: &str| format!("{}/", value.trim_end_matches('/'));
        let mut variants = vec![with_slash(root)];
        if let Ok(canonical) = std::fs::canonicalize(root) {
            let canonical = with_slash(&canonical.to_string_lossy());
            if !variants.contains(&canonical) {
                variants.push(canonical);
            }
        }
        variants
    }

    /// Build, wire, and start the query on the main thread. Tears down any
    /// live watch first, and aborts when a later `start`/`stop` superseded
    /// this epoch, so rapid graph switches never leave two queries running or
    /// install a watch after its graph closed.
    fn install(core: Weak<Core>, root: String, authoritative: bool, epoch: u64) {
        use std::sync::atomic::Ordering;
        let mtm = MainThreadMarker::new().expect("run_on_main_thread is the main thread");
        teardown_active(mtm);
        if EPOCH.load(Ordering::SeqCst) != epoch {
            return; // superseded while queued
        }
        SNAPSHOT.lock().expect("snapshot lock").clear();
        NUDGED.lock().expect("nudge lock").clear();
        *CONFLICT_VIEW.lock().expect("conflict view lock") = ConflictView {
            epoch,
            authoritative,
            gathered: false,
            paths: HashSet::new(),
        };
        let query = NSMetadataQuery::new();
        query.setNotificationBatchingInterval(UPDATE_BATCHING_INTERVAL_S);

        let scope: Retained<NSString> = unsafe { NSMetadataQueryUbiquitousDocumentsScope.copy() };
        let scopes = NSArray::from_retained_slice(&[scope]);
        // setSearchScopes/argumentArray take untyped NSArrays the bindings
        // cannot coerce typed arrays into, so message directly.
        unsafe {
            let _: () = msg_send![&query, setSearchScopes: &*scopes];
        }

        let roots = root_variants(&root);
        let path_key: Retained<NSString> = unsafe { NSMetadataItemPathKey.copy() };
        let format = NSString::from_str(
            &(0..roots.len())
                .map(|_| "(%K BEGINSWITH %@)")
                .collect::<Vec<_>>()
                .join(" OR "),
        );
        let mut arg_list: Vec<Retained<NSString>> = Vec::new();
        for variant in &roots {
            arg_list.push(path_key.copy());
            arg_list.push(NSString::from_str(variant));
        }
        let args = NSArray::from_retained_slice(&arg_list);
        let predicate: Retained<NSPredicate> = unsafe {
            msg_send![
                objc2::class!(NSPredicate),
                predicateWithFormat: &*format,
                argumentArray: &*args
            ]
        };
        query.setPredicate(Some(&predicate));

        let queue = NSOperationQueue::new();
        // Must stay serial: CloudDocs (BRQuery) schedules its own
        // unsynchronized gatherer work on this queue. On a concurrent queue
        // the gather and update batches corrupt BRQuery's result index sets
        // and abort with an uncaught NSRangeException (NSMutableIndexSet
        // addIndexesInRange in _handleReplacedItemsNotifications).
        queue.setMaxConcurrentOperationCount(1);
        unsafe { query.setOperationQueue(Some(&queue)) };

        let handler_roots = roots.clone();
        let emit_core = core.clone();
        let block = RcBlock::new(move |notification: NonNull<NSNotification>| {
            handle_notification(&core, &handler_roots, epoch, notification);
        });
        let center = NSNotificationCenter::defaultCenter();
        let query_object: &AnyObject = &query;
        let mut tokens = Vec::new();
        for name in [
            unsafe { NSMetadataQueryDidFinishGatheringNotification },
            unsafe { NSMetadataQueryDidUpdateNotification },
        ] {
            let token: Retained<AnyObject> = unsafe {
                msg_send![
                    &center,
                    addObserverForName: name,
                    object: query_object,
                    queue: &*queue,
                    usingBlock: &*block
                ]
            };
            tokens.push(token);
        }

        if !query.startQuery() {
            // Per Apple docs this means "already running" or "no predicate",
            // neither expected for this fresh query. Tear the observers down
            // and leave ACTIVE empty so the stop/start lifecycle stays sound;
            // resume-triggered sweeps keep conflict handling alive.
            tracing::warn!("iCloud metadata query failed to start; falling back to sweep triggers");
            let center = NSNotificationCenter::defaultCenter();
            for token in &tokens {
                unsafe {
                    let _: () = msg_send![&center, removeObserver: &**token];
                }
            }
            // The command already returned (this closure is fire-and-forget),
            // so surface the failure as an event. The controller runs an
            // immediate fallback sweep, because on iOS a dead watch would
            // otherwise read as "no changes".
            if let Some(core) = emit_core.upgrade() {
                core.host()
                    .emit("icloud:watch-failed", serde_json::Value::Null);
            }
            return;
        }
        *ACTIVE.lock().expect("watch lock") = Some(MainThreadBound::new(
            Watch {
                query,
                _queue: queue,
                tokens,
            },
            mtm,
        ));
    }

    /// One tracked item's state, extracted from its `NSMetadataItem`.
    struct ItemState {
        /// Graph-relative note path.
        rel: String,
        /// Absolute path, for download requests.
        abs: String,
        /// True when the content is local ("current"); false for placeholders
        /// and partial downloads.
        downloaded: bool,
        /// Content-change date (epoch ms), when the item reports one.
        mtime: Option<u64>,
        /// The provider's unresolved-conflict flag.
        conflict: bool,
    }

    impl ItemState {
        /// The snapshot value for this item.
        fn snapshot_state(&self) -> TrackedState {
            if self.downloaded {
                TrackedState::Local(self.mtime.unwrap_or(0))
            } else {
                TrackedState::Evicted(self.mtime)
            }
        }
    }

    /// Extract the tracked state from one metadata item; `None` for items
    /// that are not eligible notes ([`tracked_note_relpath`]).
    fn item_state(item: &NSMetadataItem, roots: &[String]) -> Option<ItemState> {
        let abs = attr_string(item, unsafe { NSMetadataItemPathKey })?;
        let rel = tracked_note_relpath(&abs, roots)?;
        let downloaded = attr_string(item, unsafe {
            NSMetadataUbiquitousItemDownloadingStatusKey
        })
        .is_some_and(|status| {
            status == unsafe { NSMetadataUbiquitousItemDownloadingStatusCurrent }.to_string()
        });
        let mtime = attr_date_ms(item, unsafe { NSMetadataItemFSContentChangeDateKey });
        let conflict = attr_bool(item, unsafe {
            NSMetadataUbiquitousItemHasUnresolvedConflictsKey
        });
        Some(ItemState {
            rel,
            abs,
            downloaded,
            mtime,
            conflict,
        })
    }

    /// What one notification round produced: the file events to emit and the
    /// paths the provider reports as conflicted.
    struct Round {
        changes: Vec<FileChange>,
        conflicts: Vec<String>,
    }

    /// Pure half of the nudge bookkeeping: the placeholders this round should
    /// request downloads for. Only content the device provably lacks is
    /// nudged: an item new to the snapshot, or one whose content-change date
    /// moved to a known different date (a remote edit reaching an evicted
    /// item). Everything ambiguous stays silent: an eviction of seen content,
    /// and any report without a usable date on either side. Re-downloading
    /// what the OS just evicted fights Optimize Storage and pins
    /// `fileproviderd`; the reconcile's mtime comparison catches a missed
    /// remote edit. Gather rounds never nudge (see [`handle_notification`]).
    fn plan_nudges(
        nudged: &mut HashMap<String, Option<u64>>,
        snapshot: &HashMap<String, TrackedState>,
        items: &[ItemState],
    ) -> Vec<String> {
        let mut request: Vec<String> = Vec::new();
        for item in items {
            if item.downloaded {
                nudged.remove(&item.rel);
                continue;
            }
            let missing = match snapshot.get(&item.rel) {
                None => true, // an arrival: content this device has never had
                Some(TrackedState::Local(mtime)) => item.mtime.is_some_and(|date| date != *mtime),
                Some(TrackedState::Evicted(previous)) => item
                    .mtime
                    .is_some_and(|date| previous.is_some_and(|prev| date != prev)),
            };
            if !missing || nudged.get(&item.rel) == Some(&item.mtime) {
                continue;
            }
            nudged.insert(item.rel.clone(), item.mtime);
            request.push(item.abs.clone());
        }
        request
    }

    /// Request downloads for the placeholders [`plan_nudges`] marked. Must
    /// run before the round's delta folds into [`SNAPSHOT`], because the plan
    /// compares against the previous states.
    fn nudge_pending(items: &[ItemState]) {
        let request = {
            let snapshot = SNAPSHOT.lock().expect("snapshot lock");
            let mut nudged = NUDGED.lock().expect("nudge lock");
            plan_nudges(&mut nudged, &snapshot, items)
        };
        for abs in request {
            crate::icloud::storage::request_download(std::path::Path::new(&abs));
        }
    }

    /// The items the provider flags as carrying unresolved conflict versions.
    fn conflicted_rels(items: &[ItemState]) -> Vec<String> {
        items
            .iter()
            .filter(|item| item.conflict)
            .map(|item| item.rel.clone())
            .collect()
    }

    /// Fold one round's items into the conflicted-path set: a reported item
    /// enters or leaves by its flag, a removed item leaves. Pure, so the set
    /// semantics are unit-testable next to [`apply_update_delta`]'s.
    fn apply_conflict_delta(
        conflicted: &mut HashSet<String>,
        upserted: &[ItemState],
        removed: &[String],
    ) {
        for item in upserted {
            if item.conflict {
                conflicted.insert(item.rel.clone());
            } else {
                conflicted.remove(&item.rel);
            }
        }
        for rel in removed {
            conflicted.remove(rel);
        }
    }

    /// See [`super::conflicted_paths`] for the contract. The trust conditions
    /// and the paths come from one lock read. The epoch check also covers a
    /// stopped watch whose main-thread teardown has not run yet (stop bumps
    /// [`EPOCH`] synchronously).
    pub(crate) fn conflicted_paths() -> Option<HashSet<String>> {
        use std::sync::atomic::Ordering;
        let view = CONFLICT_VIEW.lock().expect("conflict view lock");
        (view.authoritative && view.gathered && view.epoch == EPOCH.load(Ordering::SeqCst))
            .then(|| view.paths.clone())
    }

    /// Fold one round's conflict information into the live view, only when
    /// the round belongs to the view's install epoch, so a stale round never
    /// seeds a newer watch's view. A full listing (`rebuild`) replaces the
    /// set and is the only round that may declare the view gathered.
    fn fold_conflicts_into_view(
        view: &mut ConflictView,
        epoch: u64,
        upserted: &[ItemState],
        removed: &[String],
        rebuild: bool,
    ) {
        if view.epoch != epoch {
            return;
        }
        if rebuild {
            view.paths.clear();
        }
        apply_conflict_delta(&mut view.paths, upserted, removed);
        if rebuild {
            view.gathered = true;
        }
    }

    /// One gathering/update round. Updates apply the notification's own
    /// added/changed/removed delta, so cost scales with changed items. The
    /// gather round (and an update without a usable delta) snapshots the full
    /// listing.
    fn handle_notification(
        core: &Weak<Core>,
        roots: &[String],
        epoch: u64,
        notification: NonNull<NSNotification>,
    ) {
        let notification = unsafe { notification.as_ref() };
        let Some(object) = notification.object() else {
            return;
        };
        let Ok(query) = object.downcast::<NSMetadataQuery>() else {
            return;
        };

        let is_update = &*notification.name() == unsafe { NSMetadataQueryDidUpdateNotification };
        let round = if is_update {
            match update_delta(notification, roots) {
                Some((upserted, removed)) => update_round(&upserted, &removed, epoch),
                None => full_round(&query, roots, true, epoch),
            }
        } else {
            // The gather round starts from an empty snapshot, so every
            // placeholder would compare as "new" and nudging would re-request
            // every evicted file. This round only seeds the snapshot; the
            // reconcile's targeted downloads own open-path catch-up.
            full_round(&query, roots, false, epoch)
        };

        let Some(core) = core.upgrade() else {
            return;
        };
        if !round.changes.is_empty() {
            // The listing cache must not outlive a change this round observed
            // (a download materialized, a Mac-side edit landed). Try every
            // root variant: invalidation is root-checked, so the one matching
            // the open graph wins and the others are no-ops.
            for root in roots {
                let root = std::path::Path::new(root.trim_end_matches('/'));
                reflect_graph_io::invalidate_file_catalog(&core.graph, root);
            }
            if is_update {
                core.host().emit(
                    EventName::IndexChanged.as_str(),
                    serde_json::json!(round.changes),
                );
            }
        }
        if !is_update {
            // The gather round's "changes" are every downloaded note, which
            // the open-path reconcile already covers. One coarse reconcile
            // signal closes the window between its listing and the gather.
            // It fires even for an empty diff: a deletion leaves the
            // empty-snapshot diff empty, and placeholders never appear as
            // changes.
            core.host().emit(
                reflect_types::events::EventName::IndexReconcile.as_str(),
                serde_json::Value::Null,
            );
        }
        if !round.conflicts.is_empty() {
            let mut conflicts = round.conflicts;
            conflicts.sort();
            core.host()
                .emit("icloud:conflicts", serde_json::json!(conflicts));
        }
    }

    /// Apply one update notification's delta: nudge placeholders whose
    /// content this device lacks, fold the delta into the snapshot, and drop
    /// nudge marks for removed items.
    fn update_round(upserted: &[ItemState], removed: &[String], epoch: u64) -> Round {
        nudge_pending(upserted);
        let changes = {
            let mut snapshot = SNAPSHOT.lock().expect("snapshot lock");
            apply_update_delta(&mut snapshot, upserted, removed)
        };
        {
            let mut nudged = NUDGED.lock().expect("nudge lock");
            for rel in removed {
                nudged.remove(rel);
            }
        }
        {
            let mut view = CONFLICT_VIEW.lock().expect("conflict view lock");
            fold_conflicts_into_view(&mut view, epoch, upserted, removed, false);
        }
        Round {
            changes,
            conflicts: conflicted_rels(upserted),
        }
    }

    /// Snapshot the query's full results listing: the gather round (`nudge:
    /// false`), or the fallback for an update without a usable delta (`nudge:
    /// true`). Expressed through [`apply_update_delta`] (listed items as
    /// upserts, missing snapshot rows as removes) so the full and incremental
    /// paths share one set of diff rules.
    fn full_round(query: &NSMetadataQuery, roots: &[String], nudge: bool, epoch: u64) -> Round {
        query.disableUpdates();
        let results = query.results();
        let mut items: Vec<ItemState> = Vec::new();
        for item in results.iter() {
            let Ok(item) = item.downcast::<NSMetadataItem>() else {
                continue;
            };
            if let Some(state) = item_state(&item, roots) {
                items.push(state);
            }
        }
        query.enableUpdates();

        if nudge {
            nudge_pending(&items);
        }
        let listed: HashSet<&str> = items.iter().map(|item| item.rel.as_str()).collect();
        {
            // Placeholders that vanished from the listing cannot complete, so
            // drop their nudge marks along with the snapshot rows.
            let mut nudged = NUDGED.lock().expect("nudge lock");
            nudged.retain(|rel, _| listed.contains(rel.as_str()));
        }
        let changes = {
            let mut snapshot = SNAPSHOT.lock().expect("snapshot lock");
            let removed: Vec<String> = snapshot
                .keys()
                .filter(|rel| !listed.contains(rel.as_str()))
                .cloned()
                .collect();
            apply_update_delta(&mut snapshot, &items, &removed)
        };
        {
            // A full listing is authoritative: rebuild the set for its
            // epoch.
            let mut view = CONFLICT_VIEW.lock().expect("conflict view lock");
            fold_conflicts_into_view(&mut view, epoch, &items, &[], true);
        }
        Round {
            changes,
            conflicts: conflicted_rels(&items),
        }
    }

    /// The added/changed/removed items an update notification carries in its
    /// `userInfo`. `None` when the dictionary is missing entirely (fall back
    /// to a full round); empty arrays are a real "nothing tracked changed".
    fn update_delta(
        notification: &NSNotification,
        roots: &[String],
    ) -> Option<(Vec<ItemState>, Vec<String>)> {
        let info = notification.userInfo()?;
        let items_for = |key: &NSString| -> Vec<Retained<NSMetadataItem>> {
            let value: Option<Retained<AnyObject>> =
                unsafe { msg_send![&*info, objectForKey: key] };
            let Some(value) = value else {
                return Vec::new();
            };
            let Ok(array) = value.downcast::<NSArray>() else {
                return Vec::new();
            };
            array
                .iter()
                .filter_map(|item| item.downcast::<NSMetadataItem>().ok())
                .collect()
        };
        let mut upserted: Vec<ItemState> = Vec::new();
        for key in [unsafe { NSMetadataQueryUpdateAddedItemsKey }, unsafe {
            NSMetadataQueryUpdateChangedItemsKey
        }] {
            for item in items_for(key) {
                if let Some(state) = item_state(&item, roots) {
                    upserted.push(state);
                }
            }
        }
        let removed: Vec<String> = items_for(unsafe { NSMetadataQueryUpdateRemovedItemsKey })
            .iter()
            .filter_map(|item| {
                let path = attr_string(item, unsafe { NSMetadataItemPathKey })?;
                tracked_note_relpath(&path, roots)
            })
            .collect();
        Some((upserted, removed))
    }

    /// Apply a delta to the snapshot, returning the events to emit. The one
    /// home of the diff rules, free of Objective-C so it is unit testable:
    /// upserts only for local content that is new or mtime-changed; removes
    /// only for paths gone from the listing; and an eviction is silent until
    /// iCloud downloads the item again.
    fn apply_update_delta(
        snapshot: &mut HashMap<String, TrackedState>,
        upserted: &[ItemState],
        removed: &[String],
    ) -> Vec<FileChange> {
        let mut changes: Vec<FileChange> = Vec::new();
        for item in upserted {
            let state = item.snapshot_state();
            let previous = snapshot.insert(item.rel.clone(), state);
            let TrackedState::Local(mtime) = state else {
                continue; // placeholder or eviction: bytes are not local
            };
            if previous != Some(TrackedState::Local(mtime)) {
                changes.push(FileChange {
                    path: item.rel.clone(),
                    kind: ChangeKind::Upsert,
                    modified_ms: Some(mtime),
                });
            }
        }
        for rel in removed {
            if snapshot.remove(rel).is_some() {
                changes.push(FileChange {
                    path: rel.clone(),
                    kind: ChangeKind::Remove,
                    modified_ms: None,
                });
            }
        }
        changes
    }

    /// The watcher's note-tracking rule, over absolute metadata paths: an
    /// eligible Markdown note anywhere visible (the shared
    /// `reflect-graph-paths` policy), graph-relative. Tries every root
    /// variant, because Spotlight may report either side of the
    /// `/var` ↔ `/private/var` symlink. Variants are slash-terminated
    /// ([`root_variants`]), so a sibling `…/Notes-old/` never matches.
    fn tracked_note_relpath(path: &str, roots: &[String]) -> Option<String> {
        let rel = roots
            .iter()
            .find_map(|root| path.strip_prefix(root.as_str()))?;
        reflect_graph_paths::is_note(rel).then(|| rel.to_string())
    }

    /// A metadata attribute as a string; `None` when absent or another type.
    fn attr_string(item: &NSMetadataItem, key: &NSString) -> Option<String> {
        let value = item.valueForAttribute(key)?;
        value.downcast::<NSString>().ok().map(|s| s.to_string())
    }

    /// A boolean metadata attribute; absent or non-numeric reads as `false`.
    fn attr_bool(item: &NSMetadataItem, key: &NSString) -> bool {
        item.valueForAttribute(key)
            .and_then(|value| value.downcast::<NSNumber>().ok())
            .map(|number| number.boolValue())
            .unwrap_or(false)
    }

    /// A date metadata attribute as epoch ms, clamped at 0 for pre-epoch dates.
    fn attr_date_ms(item: &NSMetadataItem, key: &NSString) -> Option<u64> {
        let date = item.valueForAttribute(key)?.downcast::<NSDate>().ok()?;
        let seconds = date.timeIntervalSince1970();
        if seconds <= 0.0 {
            return Some(0);
        }
        Some((seconds * 1000.0) as u64)
    }

    #[cfg(test)]
    mod tests {
        use super::{
            ConflictView, ItemState, TrackedState, apply_conflict_delta, apply_update_delta,
            fold_conflicts_into_view, plan_nudges, root_variants, tracked_note_relpath,
        };
        use std::collections::{HashMap, HashSet};

        fn state(entries: &[(&str, TrackedState)]) -> HashMap<String, TrackedState> {
            entries
                .iter()
                .map(|(rel, tracked)| (rel.to_string(), *tracked))
                .collect()
        }

        fn local(mtime: u64) -> TrackedState {
            TrackedState::Local(mtime)
        }

        fn evicted(mtime: Option<u64>) -> TrackedState {
            TrackedState::Evicted(mtime)
        }

        fn item(rel: &str, downloaded: bool, mtime: Option<u64>) -> ItemState {
            ItemState {
                rel: rel.to_string(),
                abs: format!("/container/Notes/{rel}"),
                downloaded,
                mtime,
                conflict: false,
            }
        }

        fn shapes(changes: &[super::FileChange]) -> Vec<(String, String, Option<u64>)> {
            let mut shapes: Vec<_> = changes
                .iter()
                .map(|change| {
                    (
                        change.path.clone(),
                        change.kind.to_string(),
                        change.modified_ms,
                    )
                })
                .collect();
            shapes.sort();
            shapes
        }

        fn conflicted_item(rel: &str) -> ItemState {
            ItemState {
                conflict: true,
                ..item(rel, true, Some(1))
            }
        }

        #[test]
        fn a_stale_rounds_conflicts_never_reach_a_newer_view() {
            // The race: an old query's in-flight round completes after
            // teardown (epoch 0) or after a newer install (epoch 2). Either
            // way it folds into nothing, or a candidate sweep would skip real
            // conflicts.
            let mut view = ConflictView {
                epoch: 2,
                authoritative: true,
                gathered: false,
                paths: HashSet::new(),
            };
            fold_conflicts_into_view(&mut view, 1, &[conflicted_item("notes/a.md")], &[], true);
            assert!(!view.gathered, "a stale gather must not declare readiness");
            assert!(view.paths.is_empty());
        }

        #[test]
        fn a_current_rounds_rebuild_replaces_and_seeds_the_view() {
            let mut view = ConflictView {
                epoch: 3,
                authoritative: true,
                gathered: false,
                paths: HashSet::from(["notes/stale.md".to_string()]),
            };
            fold_conflicts_into_view(&mut view, 3, &[conflicted_item("notes/a.md")], &[], true);
            assert!(view.gathered);
            assert_eq!(view.paths, HashSet::from(["notes/a.md".to_string()]));

            // A later delta of the same epoch edits in place without
            // touching readiness.
            fold_conflicts_into_view(
                &mut view,
                3,
                &[item("notes/a.md", true, Some(2))],
                &["notes/b.md".to_string()],
                false,
            );
            assert!(view.gathered);
            assert!(view.paths.is_empty());
        }

        #[test]
        fn conflict_set_tracks_flags_across_rounds() {
            let mut conflicted: HashSet<String> = HashSet::new();
            let mut flagged = item("notes/a.md", true, Some(1));
            flagged.conflict = true;

            // A flagged report enters the set and stays across later rounds
            // that don't mention the path.
            apply_conflict_delta(&mut conflicted, std::slice::from_ref(&flagged), &[]);
            apply_conflict_delta(
                &mut conflicted,
                &[item("notes/other.md", true, Some(2))],
                &[],
            );
            assert!(conflicted.contains("notes/a.md"));

            // Resolution (the flag dropping) leaves the set…
            apply_conflict_delta(&mut conflicted, &[item("notes/a.md", true, Some(3))], &[]);
            assert!(!conflicted.contains("notes/a.md"));

            // …and so does the file disappearing from the listing.
            apply_conflict_delta(&mut conflicted, std::slice::from_ref(&flagged), &[]);
            apply_conflict_delta(&mut conflicted, &[], &["notes/a.md".to_string()]);
            assert!(conflicted.is_empty());
        }

        #[test]
        fn upserts_need_local_bytes_and_a_new_mtime() {
            // A full listing applied as a delta (how `full_round` uses it):
            // every listed item upserts, removes come precomputed.
            let mut snapshot = state(&[("notes/same.md", local(1))]);
            let listing = vec![
                item("notes/same.md", true, Some(1)),    // unchanged: no event
                item("notes/changed.md", true, Some(2)), // new content: upsert
                item("notes/stub.md", false, Some(9)),   // not downloaded: no event
            ];
            assert_eq!(
                shapes(&apply_update_delta(&mut snapshot, &listing, &[])),
                vec![(
                    "notes/changed.md".to_string(),
                    "upsert".to_string(),
                    Some(2)
                )]
            );
        }

        #[test]
        fn eviction_is_not_deletion_but_disappearance_is() {
            let mut snapshot = state(&[
                ("notes/evicted.md", local(1)),
                ("notes/deleted.md", local(1)),
            ]);
            // The evicted note stays listed placeholder-state; the deleted one
            // is gone from the listing entirely.
            let listing = vec![item("notes/evicted.md", false, None)];
            let removed = vec!["notes/deleted.md".to_string()];
            assert_eq!(
                shapes(&apply_update_delta(&mut snapshot, &listing, &removed)),
                vec![("notes/deleted.md".to_string(), "remove".to_string(), None)]
            );
        }

        #[test]
        fn plan_nudges_requests_an_arrival_once() {
            let mut nudged: HashMap<String, Option<u64>> = HashMap::new();
            let snapshot = state(&[]);
            let stub = item("notes/a.md", false, Some(5));

            // First sighting of unknown content: request it. Every later
            // round with the same content date: already marked.
            assert_eq!(
                plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&stub)),
                vec!["/container/Notes/notes/a.md".to_string()]
            );
            assert!(plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&stub)).is_empty());

            // Completion clears the mark.
            let downloaded = item("notes/a.md", true, Some(5));
            assert!(
                plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&downloaded)).is_empty()
            );
            assert!(!nudged.contains_key("notes/a.md"));
        }

        #[test]
        fn plan_nudges_leaves_evictions_alone() {
            // The OS evicted content we already saw locally: same content
            // date, bytes offloaded. The eviction stays silent so it does not
            // fight Optimize Storage.
            let mut nudged: HashMap<String, Option<u64>> = HashMap::new();
            let snapshot = state(&[("notes/a.md", local(5))]);
            let evictee = item("notes/a.md", false, Some(5));
            assert!(plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&evictee)).is_empty());
        }

        #[test]
        fn plan_nudges_stays_silent_when_the_content_date_is_unknown() {
            let mut nudged: HashMap<String, Option<u64>> = HashMap::new();
            // An eviction reported without a content-change date does not read
            // as "missing". The reconcile's mtime comparison catches a missed
            // real edit.
            let snapshot = state(&[("notes/a.md", local(5)), ("notes/b.md", evicted(None))]);
            let dateless = item("notes/a.md", false, None);
            assert!(
                plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&dateless)).is_empty()
            );
            // A date appearing on an item whose previous date was unknown is
            // metadata arriving, not a provable remote edit: silent too.
            let dated = item("notes/b.md", false, Some(7));
            assert!(plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&dated)).is_empty());
        }

        #[test]
        fn plan_nudges_requests_a_remote_edit_reaching_an_evicted_item() {
            let mut nudged: HashMap<String, Option<u64>> = HashMap::new();
            // Already evicted at content date 5; the cloud now reports 7: a
            // remote edit whose bytes this device lacks.
            let snapshot = state(&[("notes/a.md", evicted(Some(5)))]);
            let edited = item("notes/a.md", false, Some(7));
            assert_eq!(
                plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&edited)),
                vec!["/container/Notes/notes/a.md".to_string()]
            );
            // The same report again: already requested for date 7.
            let snapshot = state(&[("notes/a.md", evicted(Some(7)))]);
            assert!(plan_nudges(&mut nudged, &snapshot, std::slice::from_ref(&edited)).is_empty());
        }

        #[test]
        fn update_delta_applies_incrementally_with_the_same_rules() {
            let mut snapshot = state(&[
                ("notes/same.md", local(1)),
                ("notes/evictee.md", local(3)),
                ("notes/deleted.md", local(4)),
            ]);
            let upserted = vec![
                item("notes/same.md", true, Some(1)), // unchanged mtime: no event
                item("notes/changed.md", true, Some(2)), // new content: upsert
                item("notes/stub.md", false, Some(9)), // placeholder: tracked, silent
                item("notes/evictee.md", false, Some(3)), // eviction: silent, stays listed
            ];
            let removed = vec![
                "notes/deleted.md".to_string(),
                "notes/unknown.md".to_string(), // never tracked: no event
            ];
            let changes = apply_update_delta(&mut snapshot, &upserted, &removed);
            assert_eq!(
                shapes(&changes),
                vec![
                    (
                        "notes/changed.md".to_string(),
                        "upsert".to_string(),
                        Some(2)
                    ),
                    ("notes/deleted.md".to_string(), "remove".to_string(), None),
                ]
            );
            // The snapshot now carries the delta: the placeholder and the
            // evictee as evicted (content dates preserved for the changed-only
            // nudge), the arrival's mtime, and no deleted row.
            assert_eq!(
                snapshot,
                state(&[
                    ("notes/same.md", local(1)),
                    ("notes/changed.md", local(2)),
                    ("notes/stub.md", evicted(Some(9))),
                    ("notes/evictee.md", evicted(Some(3))),
                ])
            );
        }

        #[test]
        fn a_download_completion_in_an_update_upserts_once() {
            let mut snapshot = state(&[("notes/a.md", evicted(None))]);
            let changes =
                apply_update_delta(&mut snapshot, &[item("notes/a.md", true, Some(5))], &[]);
            assert_eq!(
                shapes(&changes),
                vec![("notes/a.md".to_string(), "upsert".to_string(), Some(5))]
            );
            // The same completion reported again (e.g. an attribute-only
            // change round) is snapshot-equal, so no duplicate event.
            let changes =
                apply_update_delta(&mut snapshot, &[item("notes/a.md", true, Some(5))], &[]);
            assert!(changes.is_empty());
        }

        #[test]
        fn root_variants_are_slash_terminated_and_include_the_canonical_twin() {
            let dir = tempfile::tempdir().expect("tempdir");
            let root = dir.path().to_string_lossy().into_owned();
            let variants = root_variants(&root);
            assert_eq!(variants[0], format!("{root}/"));
            assert!(variants.iter().all(|variant| variant.ends_with('/')));
            // macOS tempdirs live behind the /var → /private/var symlink; the
            // canonical twin must be present (deduped when root is already
            // canonical).
            let canonical = std::fs::canonicalize(dir.path()).expect("canonicalize");
            let canonical = format!("{}/", canonical.to_string_lossy());
            assert!(variants.contains(&canonical));
            let unique: std::collections::BTreeSet<&String> = variants.iter().collect();
            assert_eq!(unique.len(), variants.len(), "variants must not repeat");
        }

        #[test]
        fn tracks_notes_relative_to_any_root_variant() {
            let roots = vec![
                "/var/mobile/Containers/Notes/".to_string(),
                "/private/var/mobile/Containers/Notes/".to_string(),
            ];
            // Spotlight may report the resolved (/private) side of the root
            // symlink; either variant must strip.
            assert_eq!(
                tracked_note_relpath("/var/mobile/Containers/Notes/daily/2026-07-04.md", &roots),
                Some("daily/2026-07-04.md".to_string())
            );
            assert_eq!(
                tracked_note_relpath("/private/var/mobile/Containers/Notes/notes/idea.md", &roots),
                Some("notes/idea.md".to_string())
            );
            assert_eq!(
                tracked_note_relpath("/var/mobile/Containers/Notes/.reflect/index.sqlite", &roots),
                None
            );
            assert_eq!(tracked_note_relpath("/elsewhere/notes/a.md", &roots), None);
            // A sibling directory sharing the root as a string prefix is not
            // inside the graph: the slash-terminated variant refuses it.
            assert_eq!(
                tracked_note_relpath("/var/mobile/Containers/Notes-old/notes/a.md", &roots),
                None
            );
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
mod platform {
    use std::sync::Arc;

    use reflect_types::AppResult;

    use crate::Core;

    /// No iCloud metadata queries off Apple platforms, so these are no-ops.
    pub fn start(_core: &Arc<Core>, _root: String, _authoritative: bool) -> AppResult<()> {
        Ok(())
    }

    pub fn stop(_core: &Core) -> AppResult<()> {
        Ok(())
    }

    /// No query, so "unknown": scoped sweeps fall back to full.
    pub(crate) fn conflicted_paths() -> Option<std::collections::HashSet<String>> {
        None
    }
}
