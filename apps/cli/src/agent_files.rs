use std::{
    io::{self, Read},
    path::Path,
};

use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::{
    ambient_authority,
    fs::{Dir, OpenOptions},
};
use reflect_graph_paths::{eviction_placeholder, is_dataless, is_safe_visible};
use serde::Serialize;

pub struct GraphFiles(Dir);

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LocalRead {
    Content { content: String },
    Missing,
    Unavailable,
}

impl GraphFiles {
    pub fn open(root: &Path) -> io::Result<Self> {
        Dir::open_ambient_dir(root, ambient_authority()).map(Self)
    }

    pub fn read(&self, path: &str) -> io::Result<LocalRead> {
        if !is_safe_visible(path) {
            return Ok(LocalRead::Unavailable);
        }
        let mut parts = path.split('/').peekable();
        let mut directory = self.0.try_clone()?;
        let name = loop {
            let part = parts.next().expect("a visible path is nonempty");
            if parts.peek().is_none() {
                break part;
            }
            match directory.open_dir_nofollow(part) {
                Ok(next) => directory = next,
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    return Ok(LocalRead::Missing);
                }
                Err(_) => return Ok(LocalRead::Unavailable),
            }
        };
        let mut options = OpenOptions::new();
        options.read(true).follow(FollowSymlinks::No);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.custom_flags(rustix::fs::OFlags::NONBLOCK.bits() as i32);
        }
        let mut file = match directory.open_with(name, &options) {
            Ok(file) => file.into_std(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let stub = eviction_placeholder(Path::new(name)).unwrap();
                return Ok(match directory.symlink_metadata(stub) {
                    Ok(meta) if meta.is_file() => LocalRead::Unavailable,
                    Err(error) if error.kind() == io::ErrorKind::NotFound => LocalRead::Missing,
                    _ => LocalRead::Unavailable,
                });
            }
            Err(_) => return Ok(LocalRead::Unavailable),
        };
        let metadata = file.metadata()?;
        if !metadata.is_file() || is_dataless(&metadata) {
            return Ok(LocalRead::Unavailable);
        }
        let mut content = String::new();
        file.read_to_string(&mut content)?;
        Ok(LocalRead::Content {
            content: reflect_utils::normalize_line_endings(content),
        })
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn refuses_links_and_detects_legacy_eviction() {
        let graph = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.md"), "secret").unwrap();
        symlink(outside.path(), graph.path().join("linked")).unwrap();
        symlink(
            outside.path().join("secret.md"),
            graph.path().join("leaf.md"),
        )
        .unwrap();
        fs::write(graph.path().join(".evicted.md.icloud"), "").unwrap();
        fs::write(graph.path().join("local.md"), "local\r\n").unwrap();
        let files = GraphFiles::open(graph.path()).unwrap();
        for path in ["linked/secret.md", "leaf.md", "../escape.md"] {
            assert!(!matches!(
                files.read(path).unwrap(),
                LocalRead::Content { .. }
            ));
        }
        assert!(matches!(
            files.read("evicted.md").unwrap(),
            LocalRead::Unavailable
        ));
        assert!(matches!(
            files.read("missing.md").unwrap(),
            LocalRead::Missing
        ));
        assert!(
            matches!(files.read("local.md").unwrap(), LocalRead::Content { content } if content == "local\n")
        );
    }

    #[test]
    fn replacing_the_root_path_does_not_redirect_a_held_graph_handle() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("graph");
        let moved = parent.path().join("moved");
        let outside = tempfile::tempdir().unwrap();
        fs::create_dir(&root).unwrap();
        fs::write(root.join("note.md"), "local").unwrap();
        fs::write(outside.path().join("note.md"), "outside").unwrap();
        let files = GraphFiles::open(&root).unwrap();
        fs::rename(&root, &moved).unwrap();
        symlink(outside.path(), &root).unwrap();
        assert!(
            matches!(files.read("note.md").unwrap(), LocalRead::Content { content } if content == "local")
        );
    }
}
