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

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, Once, PoisonError, RwLock};
use std::time::Duration;

use git2::Oid;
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

/// `gc.bigPackThreshold`: a pack of this size or more is never rewritten. It
/// bounds the time of one repack, which iOS can interrupt in the background.
const KEEP_PACK_BYTES: u64 = 64 * 1024 * 1024;

/// The layout of a version 2 `.idx` file: a magic number and a version, 256
/// cumulative object counts, then the sorted object ids.
const IDX_HEADER: [u8; 8] = [0xff, b't', b'O', b'c', 0, 0, 0, 2];
const IDX_COUNT_OFFSET: usize = 8 + 255 * 4;
const IDX_IDS_OFFSET: usize = 8 + 256 * 4;
const ID_BYTES: usize = 20;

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
    Ok(small_packs(&objects.join("pack"), KEEP_PACK_BYTES)?.len() > PACK_LIMIT)
}

/// Write the loose objects and the objects of every pack below
/// `keep_pack_bytes` into one new pack, then remove what it replaces.
pub(super) fn repack(root: &Path, keep_pack_bytes: u64) -> AppResult<Repack> {
    let repo = open_existing(root)?;
    let objects = repo.path().join("objects");
    let pack_dir = objects.join("pack");

    let old_packs = small_packs(&pack_dir, keep_pack_bytes)?;
    let old_loose = loose_objects(&objects)?;
    let mut builder = repo.packbuilder()?;
    for stem in &old_packs {
        for id in pack_object_ids(&stem.with_extension("idx"))? {
            builder.insert_object(id, None)?;
        }
    }
    for (id, _) in &old_loose {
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

/// The complete packs in `pack_dir` below `keep_pack_bytes` as paths without
/// extension, minus `.keep` packs.
fn small_packs(pack_dir: &Path, keep_pack_bytes: u64) -> AppResult<Vec<PathBuf>> {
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
            && entry.metadata()?.len() < keep_pack_bytes
        {
            stems.push(path.with_extension(""));
        }
    }
    Ok(stems)
}

fn pack_object_ids(idx: &Path) -> AppResult<Vec<Oid>> {
    let bytes = fs::read(idx)?;
    let ids = bytes
        .starts_with(&IDX_HEADER)
        .then(|| bytes.get(IDX_COUNT_OFFSET..IDX_IDS_OFFSET))
        .flatten()
        .and_then(|count| count.try_into().ok())
        .map(|count| u32::from_be_bytes(count) as usize)
        .and_then(|count| bytes.get(IDX_IDS_OFFSET..)?.get(..count * ID_BYTES))
        .ok_or_else(|| AppError::io(format!("unreadable pack index: {}", idx.display())))?;
    ids.as_chunks::<ID_BYTES>()
        .0
        .iter()
        .map(|id| Ok(Oid::from_bytes(id)?))
        .collect()
}

/// The id and the path of every loose object.
fn loose_objects(objects: &Path) -> AppResult<Vec<(Oid, PathBuf)>> {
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
            // `Oid::from_str` also takes a short prefix: check the length.
            if name.len() != 38 {
                continue;
            }
            // Any other file is a temp file, not an object.
            if let Ok(id) = Oid::from_str(&format!("{prefix}{name}")) {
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
