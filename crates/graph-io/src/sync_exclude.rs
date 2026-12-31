//! The graph root's `.sync-exclude.lst`: the ignore file that the Nextcloud
//! and ownCloud desktop clients read from a synced folder.

use std::fs;
use std::io::Write;
use std::path::Path;

use reflect_types::AppResult;

pub const FILE_NAME: &str = ".sync-exclude.lst";

const DEFAULT_PATTERNS: [&str; 2] = [".reflect", ".git"];

/// Add the patterns that keep `.reflect/` and `.git/` out of a file-sync
/// client. Existing lines stay as they are.
pub fn ensure_defaults(root: &Path) -> AppResult<()> {
    let path = root.join(FILE_NAME);
    let existing = match fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.file_type().is_file() => fs::read_to_string(&path)?,
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error.into()),
    };
    let missing: Vec<&str> = DEFAULT_PATTERNS
        .into_iter()
        .filter(|pattern| !existing.lines().any(|line| line.trim() == *pattern))
        .collect();
    if missing.is_empty() {
        return Ok(());
    }

    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)?;
    if !existing.is_empty() && !existing.ends_with('\n') {
        writeln!(file)?;
    }
    for pattern in missing {
        writeln!(file, "{pattern}")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn read(root: &Path) -> String {
        fs::read_to_string(root.join(FILE_NAME)).unwrap()
    }

    #[test]
    fn creates_the_file_with_the_defaults() {
        let dir = tempdir().unwrap();
        ensure_defaults(dir.path()).unwrap();
        assert_eq!(read(dir.path()), ".reflect\n.git\n");
    }

    #[test]
    fn appends_only_the_missing_patterns() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join(FILE_NAME), "*.tmp\n.git").unwrap();
        ensure_defaults(dir.path()).unwrap();
        assert_eq!(read(dir.path()), "*.tmp\n.git\n.reflect\n");
    }

    #[test]
    fn leaves_a_complete_file_untouched() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join(FILE_NAME), ".git\n\n.reflect\n# mine\n").unwrap();
        ensure_defaults(dir.path()).unwrap();
        assert_eq!(read(dir.path()), ".git\n\n.reflect\n# mine\n");
    }

    #[cfg(unix)]
    #[test]
    fn leaves_a_symlink_untouched() {
        let dir = tempdir().unwrap();
        let outside = tempdir().unwrap();
        let target = outside.path().join("target");
        fs::write(&target, "").unwrap();
        std::os::unix::fs::symlink(&target, dir.path().join(FILE_NAME)).unwrap();
        ensure_defaults(dir.path()).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "");
    }
}
