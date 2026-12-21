//! Object database maintenance: the repack that `git gc --auto` would run.
//!
//! libgit2 has no `gc`. Every commit writes loose objects (one zlib file per
//! object, no deltas) and every fetch keeps its pack as received, so a
//! long-used repository holds thousands of loose objects and hundreds of
//! packs. Each object write then searches every pack index, and a revwalk
//! keeps one file descriptor per pack open.
//!
//! [`maintain`] checks the same cheap thresholds as `git gc --auto` and, when
//! one is crossed, writes the loose objects and the objects of the small packs
//! into one new pack, then removes what the new pack holds. A pack of
//! [`KEEP_PACK_BYTES`] or more stays as it is, as with `gc.bigPackThreshold`,
//! so the work follows the new data and not the size of the repository. It
//! never decides reachability, so it never removes an object that is not in
//! the new pack.

use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, Once, PoisonError, RwLock};
use std::time::Duration;

use git2::{ObjectFormat, ObjectType, Oid, PackBuilder, Repository};
use reflect_types::{AppError, AppResult};

use super::repo::open_existing;

/// The open pack files libgit2 may keep at once. Above it, libgit2 closes the
/// least recently used one. iOS gives an app 256 file descriptors.
const MWINDOW_FILE_LIMIT: usize = 64;

/// `gc.auto`, estimated from one of the 256 fan-out directories.
const LOOSE_OBJECT_LIMIT: usize = 6700;
const LOOSE_SAMPLE_DIR: &str = "17";

/// `gc.autoPackLimit`: repack above this many small packs.
pub(crate) const PACK_LIMIT: usize = 50;

/// `gc.bigPackThreshold`: a pack of this size or more is never rewritten, so
/// the time of one repack follows the new data. iOS can interrupt a long one.
const KEEP_PACK_BYTES: u64 = 64 * 1024 * 1024;

/// The layout of a version 2 `.idx` file: a magic number and a version, 256
/// cumulative object counts, then the sorted object ids.
const IDX_HEADER: [u8; 8] = [0xff, b't', b'O', b'c', 0, 0, 0, 2];
const IDX_COUNT_OFFSET: usize = 8 + 255 * 4;
const IDX_IDS_OFFSET: usize = 8 + 256 * 4;

/// libgit2 writes a pack to `pack/pack_git2_XXXXXX` and renames it when it is
/// complete. A process killed in between leaves the temp file behind.
const TEMP_PACK_PREFIX: &str = "pack_git2_";
/// Older temp packs belong to no running write.
const TEMP_PACK_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);

/// Files that belong to a pack, removed with it. `.idx` goes first, so
/// libgit2 stops listing the pack before its data disappears.
const PACK_EXTENSIONS: [&str; 5] = ["idx", "pack", "rev", "bitmap", "mtimes"];

type ObjectLock = Arc<RwLock<()>>;

/// One lock per repository between the commands that read objects outside
/// the graph lock (readers) and a repack removing packs (the writer).
static OBJECT_LOCKS: LazyLock<Mutex<HashMap<PathBuf, ObjectLock>>> = LazyLock::new(Mutex::default);

fn object_lock(root: &Path) -> ObjectLock {
    let key = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let mut locks = OBJECT_LOCKS.lock().unwrap_or_else(PoisonError::into_inner);
    Arc::clone(locks.entry(key).or_default())
}

/// Run `f`, which reads objects without the graph lock (fetch, push, status),
/// while no repack removes packs. Readers do not wait for each other.
pub(super) fn with_object_read<T>(root: &Path, f: impl FnOnce() -> T) -> T {
    let lock = object_lock(root);
    let _guard = lock.read().unwrap_or_else(PoisonError::into_inner);
    f()
}

/// What a repack did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Repack {
    pub objects: usize,
    /// The size of the new pack.
    pub bytes: u64,
    pub removed_packs: usize,
    pub removed_loose_objects: usize,
}

/// Bound the pack files libgit2 keeps open (see [`MWINDOW_FILE_LIMIT`]).
/// Call it before the first libgit2 call of the process; later calls do
/// nothing.
pub fn configure_libgit2() {
    static CONFIGURE: Once = Once::new();
    CONFIGURE.call_once(|| {
        // SAFETY: the option is an unsynchronized libgit2 global, so no other
        // thread may use libgit2 during this write. `Once` makes it the only
        // write, and `Core::new` calls it before the core exists: every
        // libgit2 call in the app runs inside a core command.
        if let Err(err) = unsafe { git2::opts::set_mwindow_file_limit(MWINDOW_FILE_LIMIT) } {
            tracing::warn!(%err, "failed to limit libgit2's open pack files");
        }
    });
}

/// Repack the repository when it has too many loose objects or packs.
/// Returns `None` below both thresholds.
///
/// The pack is written outside the graph lock, so note writes and commits go
/// on meanwhile: objects they add are not in the snapshot and stay. Only the
/// removal takes the graph lock, and the object lock that fetch, push and
/// status read under.
pub fn maintain(root: &Path) -> AppResult<Option<Repack>> {
    let objects = open_existing(root)?.path().join("objects");
    remove_stale_temp_packs(&objects.join("pack"))?;
    if !needs_repack(&objects)? {
        return Ok(None);
    }
    tracing::info!("git_maintain started");
    repack(root, KEEP_PACK_BYTES).map(Some)
}

fn needs_repack(objects: &Path) -> AppResult<bool> {
    let loose = fs::read_dir(objects.join(LOOSE_SAMPLE_DIR)).map_or(0, |entries| entries.count());
    if loose > LOOSE_OBJECT_LIMIT.div_ceil(256) {
        return Ok(true);
    }
    Ok(packs_below(&objects.join("pack"), KEEP_PACK_BYTES)?.len() > PACK_LIMIT)
}

/// Write the loose objects and the objects of every pack below
/// `keep_pack_bytes` into one new pack, then remove what it replaces.
pub(super) fn repack(root: &Path, keep_pack_bytes: u64) -> AppResult<Repack> {
    let repo = open_existing(root)?;
    let objects = repo.path().join("objects");
    let pack_dir = objects.join("pack");

    let mut old_packs = packs_below(&pack_dir, keep_pack_bytes)?;
    let format = repo.object_format();
    let old_loose = loose_objects(&objects, format)?;
    // Sorted, so a repack that retries after a crash writes the same pack.
    let mut ids: BTreeSet<Oid> = old_loose.iter().map(|(id, _)| *id).collect();
    for stem in &old_packs {
        ids.extend(pack_object_ids(stem, format)?);
    }
    // A repack that stopped before the removal leaves a big pack of the same
    // objects.
    for stem in packs_below(&pack_dir, u64::MAX)? {
        if !old_packs.contains(&stem)
            && pack_object_ids(&stem, format)
                .is_ok_and(|held| held.iter().all(|id| ids.contains(id)))
        {
            old_packs.push(stem);
        }
    }
    let mut builder = repo.packbuilder()?;
    insert_by_path(&repo, &mut builder, &ids)?;
    // Then every other object (unreachable, staged, reflog-only): the new
    // pack must hold all of `ids`. Inserting an id twice is a no-op.
    for id in &ids {
        builder.insert_object(*id, None)?;
    }
    if builder.object_count() == 0 {
        return Ok(Repack::default());
    }
    builder.write(&pack_dir, 0)?;
    let new_pack = builder
        .name()?
        .map(|name| format!("pack-{name}"))
        .ok_or_else(|| AppError::io("the new pack has no name"))?;
    let packed = builder.object_count();
    drop(builder);
    drop(repo);
    // The old copies go next: the new pack must be on disk first.
    for ext in ["pack", "idx"] {
        fs::File::open(pack_dir.join(format!("{new_pack}.{ext}")))?.sync_all()?;
    }
    fs::File::open(&pack_dir)?.sync_all()?;
    let bytes = fs::metadata(pack_dir.join(format!("{new_pack}.pack")))?.len();

    #[cfg(test)]
    super::fault::trip(super::fault::FaultPoint::BeforeRepackRemove)?;
    reflect_graph_io::with_graph_lock(root, || {
        let lock = object_lock(root);
        let _readers_done = lock.write().unwrap_or_else(PoisonError::into_inner);
        let mut outcome = Repack {
            objects: packed,
            bytes,
            ..Repack::default()
        };
        for stem in &old_packs {
            if stem.file_name() != Some(OsStr::new(&new_pack)) {
                remove_pack(stem)?;
                outcome.removed_packs += 1;
            }
        }
        if outcome.removed_packs > 0 {
            // A git CLI index over the removed packs.
            remove_if_exists(&pack_dir.join("multi-pack-index"))?;
        }
        for (_, path) in &old_loose {
            remove_if_exists(path)?;
            outcome.removed_loose_objects += 1;
            // Fails while another object lives in the fan-out directory.
            if let Some(dir) = path.parent() {
                let _ = fs::remove_dir(dir);
            }
        }
        Ok(outcome)
    })
}

/// The complete packs in `pack_dir` below `max_bytes` as paths without
/// extension, minus `.keep` packs.
fn packs_below(pack_dir: &Path, max_bytes: u64) -> AppResult<Vec<PathBuf>> {
    let mut stems = Vec::new();
    let Ok(entries) = fs::read_dir(pack_dir) else {
        return Ok(stems);
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if path.extension().is_some_and(|ext| ext == "pack")
            && path.with_extension("idx").exists()
            && !path.with_extension("keep").exists()
            && entry.metadata()?.len() < max_bytes
        {
            stems.push(path.with_extension(""));
        }
    }
    Ok(stems)
}

/// Insert the commits in `ids` newest first, and their trees and blobs with
/// paths: libgit2 picks delta bases by path and insertion order. An object
/// that does not parse is left to the caller.
fn insert_by_path(
    repo: &Repository,
    builder: &mut PackBuilder<'_>,
    ids: &BTreeSet<Oid>,
) -> AppResult<()> {
    let odb = repo.odb()?;
    let mut commits = Vec::new();
    for id in ids {
        if odb.read_header(*id)?.1 == ObjectType::Commit
            && let Ok(commit) = repo.find_commit(*id)
        {
            commits.push((Reverse(commit.time().seconds()), *id, commit.tree_id()));
        }
    }
    commits.sort_unstable();
    let mut left: HashSet<Oid> = ids.iter().copied().collect();
    for (_, id, root_tree) in commits {
        builder.insert_object(id, None)?;
        let mut trees = vec![(root_tree, String::new())];
        while let Some((tree_id, dir)) = trees.pop() {
            if !left.remove(&tree_id) {
                continue;
            }
            builder.insert_object(tree_id, Some(&dir))?;
            let Ok(tree) = repo.find_tree(tree_id) else {
                continue;
            };
            for entry in &tree {
                let id = entry.id();
                if !left.contains(&id) {
                    continue;
                }
                let path = format!("{dir}/{}", String::from_utf8_lossy(entry.name_bytes()));
                if entry.kind() == Some(ObjectType::Tree) {
                    trees.push((id, path));
                } else {
                    left.remove(&id);
                    builder.insert_object(id, Some(&path))?;
                }
            }
        }
    }
    Ok(())
}

fn id_bytes(format: ObjectFormat) -> usize {
    match format {
        ObjectFormat::Sha256 => 32,
        _ => 20,
    }
}

/// The ids in the `.idx` of a pack. The count must match the `.pack` header:
/// an id missed here is an object lost when the pack is removed.
fn pack_object_ids(stem: &Path, format: ObjectFormat) -> AppResult<Vec<Oid>> {
    let idx = stem.with_extension("idx");
    let mut pack_header = [0; 12];
    fs::File::open(stem.with_extension("pack"))?.read_exact(&mut pack_header)?;
    let bytes = fs::read(&idx)?;
    let ids = bytes
        .starts_with(&IDX_HEADER)
        .then(|| bytes.get(IDX_COUNT_OFFSET..IDX_IDS_OFFSET))
        .flatten()
        .filter(|count| *count == &pack_header[8..])
        .and_then(|count| count.try_into().ok())
        .map(|count| u32::from_be_bytes(count) as usize)
        .and_then(|count| bytes.get(IDX_IDS_OFFSET..)?.get(..count * id_bytes(format)))
        .ok_or_else(|| AppError::io(format!("unreadable pack index: {}", idx.display())))?;
    ids.chunks_exact(id_bytes(format))
        .map(|id| Ok(Oid::from_bytes(id)?))
        .collect()
}

/// The id and the path of every loose object.
fn loose_objects(objects: &Path, format: ObjectFormat) -> AppResult<Vec<(Oid, PathBuf)>> {
    let mut found = Vec::new();
    for entry in fs::read_dir(objects)? {
        let entry = entry?;
        let prefix = entry.file_name().to_string_lossy().into_owned();
        if prefix.len() != 2 || !entry.file_type()?.is_dir() {
            continue;
        }
        for object in fs::read_dir(entry.path())? {
            let object = object?;
            let name = object.file_name().to_string_lossy().into_owned();
            // `Oid::from_str_ext` also takes a short prefix: check the length.
            if name.len() != id_bytes(format) * 2 - prefix.len() {
                continue;
            }
            // Any other file is a temp file, not an object.
            if let Ok(id) = Oid::from_str_ext(&format!("{prefix}{name}"), format) {
                found.push((id, object.path()));
            }
        }
    }
    Ok(found)
}

fn remove_pack(stem: &Path) -> AppResult<()> {
    for ext in PACK_EXTENSIONS {
        remove_if_exists(&stem.with_extension(ext))?;
    }
    Ok(())
}

fn remove_stale_temp_packs(pack_dir: &Path) -> AppResult<()> {
    let Ok(entries) = fs::read_dir(pack_dir) else {
        return Ok(());
    };
    for entry in entries {
        let entry = entry?;
        let stale = entry
            .metadata()?
            .modified()?
            .elapsed()
            .is_ok_and(|age| age > TEMP_PACK_MAX_AGE);
        if stale
            && entry
                .file_name()
                .to_string_lossy()
                .starts_with(TEMP_PACK_PREFIX)
        {
            remove_if_exists(&entry.path())?;
        }
    }
    Ok(())
}

fn remove_if_exists(path: &Path) -> AppResult<()> {
    match fs::remove_file(path) {
        Err(err) if err.kind() != io::ErrorKind::NotFound => Err(err.into()),
        _ => Ok(()),
    }
}
