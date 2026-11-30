//! macOS `PATH` resolution for local AI CLIs (`claude`, `codex`, `gemini`).
//!
//! Packaged macOS apps launched from Finder/Dock inherit a minimal `PATH`
//! (`/usr/bin:/bin:/usr/sbin:/sbin`), which misses Homebrew, Volta, nvm, fnm,
//! mise, pnpm, bun, and `~/.local/bin`. We combine a once-cached, bounded
//! login-shell probe with deterministic fallback directories so both binary
//! lookup and `#!/usr/bin/env node` shebangs work reliably.

use std::collections::HashSet;
use std::ffi::OsString;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use super::detect::{new_probe_command, run_probe_with_timeout};

const PATH_SENTINEL: &str = "__REFLECT_PATH__";
const SHELL_PROBE_TIMEOUT: Duration = Duration::from_millis(2500);

static SHELL_PATH_CACHE: Mutex<Option<String>> = Mutex::new(None);

/// Returns the cached login-shell `PATH`, or runs `probe` outside the lock and
/// caches the result only when it succeeds with a non-empty value. Failed or
/// timed-out probes leave the cache empty so subsequent calls can retry.
async fn get_or_probe_shell_path<F, Fut>(cache: &Mutex<Option<String>>, probe: F) -> Option<String>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Option<String>>,
{
    if let Ok(guard) = cache.lock()
        && let Some(cached) = guard.as_ref()
    {
        return Some(cached.clone());
    }

    let probed = probe().await.filter(|value| !value.trim().is_empty())?;
    if let Ok(mut guard) = cache.lock() {
        if let Some(existing) = guard.as_ref() {
            return Some(existing.clone());
        }
        *guard = Some(probed.clone());
    }
    Some(probed)
}

/// Resolves the effective `PATH` for discovering and spawning local AI CLIs.
pub(super) async fn resolve_path() -> String {
    let shell_path = get_or_probe_shell_path(&SHELL_PATH_CACHE, probe_login_shell_path).await;
    let home = dirs::home_dir();
    let env_path = std::env::var("PATH").ok();

    let mut groups: Vec<Vec<PathBuf>> = Vec::with_capacity(3);
    if let Some(raw) = shell_path.as_deref() {
        groups.push(split_colon_paths(raw));
    }
    groups.push(static_fallback_dirs(home.as_deref()));
    if let Some(raw) = env_path.as_deref() {
        groups.push(split_colon_paths(raw));
    }

    merge_path_entries(&groups)
}

/// Locates an executable binary by name along `resolved_path`.
///
/// Relative `PATH` entries are resolved against the current working directory
/// so spawning the returned path with a different `current_dir(...)` never
/// fails on a relative executable path.
pub(super) fn find_binary(name: &str, resolved_path: &str) -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok();
    find_binary_with_cwd(name, resolved_path, cwd.as_deref())
}

/// Resolves a non-empty environment path override into an absolute path
/// against `cwd`. Returns `None` when unset or whitespace-only.
pub(super) fn resolve_path_override(
    env_override: Option<OsString>,
    cwd: Option<&Path>,
) -> Option<PathBuf> {
    let raw = env_override.filter(|value| !value.to_string_lossy().trim().is_empty())?;
    normalize_path_entry(&PathBuf::from(raw), cwd)
}

fn normalize_path_entry(entry: &Path, cwd: Option<&Path>) -> Option<PathBuf> {
    if entry.as_os_str().is_empty() {
        return None;
    }
    if entry.is_absolute() {
        Some(entry.to_path_buf())
    } else if let Some(cwd) = cwd {
        let trimmed = entry.strip_prefix(".").unwrap_or(entry);
        if trimmed.as_os_str().is_empty() {
            Some(cwd.to_path_buf())
        } else {
            Some(cwd.join(trimmed))
        }
    } else {
        Some(entry.to_path_buf())
    }
}

fn find_binary_with_cwd(name: &str, resolved_path: &str, cwd: Option<&Path>) -> Option<PathBuf> {
    for dir in std::env::split_paths(resolved_path) {
        let Some(resolved_dir) = normalize_path_entry(&dir, cwd) else {
            continue;
        };
        let candidate = resolved_dir.join(name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    meta.is_file() && (meta.permissions().mode() & 0o111 != 0)
}

fn split_colon_paths(raw: &str) -> Vec<PathBuf> {
    std::env::split_paths(raw)
        .filter(|path| !path.as_os_str().is_empty())
        .collect()
}

/// Extracts the `$PATH` payload bracketed by `__REFLECT_PATH__` sentinels.
/// Login shells often print banners/MOTDs before or after our `printf`.
fn extract_sentinel_path(stdout: &str) -> Option<String> {
    let start = stdout.find(PATH_SENTINEL)? + PATH_SENTINEL.len();
    let rest = &stdout[start..];
    let end = rest.find(PATH_SENTINEL)?;
    let extracted = rest[..end].trim();
    if extracted.is_empty() {
        None
    } else {
        Some(extracted.to_owned())
    }
}

/// Merges ordered path groups while normalizing relative entries against `cwd`
/// and deduplicating entries (first occurrence wins).
fn merge_path_entries_with_cwd(groups: &[Vec<PathBuf>], cwd: Option<&Path>) -> String {
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut merged: Vec<PathBuf> = Vec::new();
    for group in groups {
        for entry in group {
            let Some(normalized) = normalize_path_entry(entry, cwd) else {
                continue;
            };
            if seen.insert(normalized.clone()) {
                merged.push(normalized);
            }
        }
    }
    std::env::join_paths(&merged)
        .map(|joined| joined.to_string_lossy().into_owned())
        .unwrap_or_else(|_| {
            merged
                .iter()
                .map(|path| path.to_string_lossy())
                .collect::<Vec<_>>()
                .join(":")
        })
}

/// Merges ordered path groups while normalizing relative entries against the
/// current working directory and deduplicating entries (first occurrence wins).
fn merge_path_entries(groups: &[Vec<PathBuf>]) -> String {
    let cwd = std::env::current_dir().ok();
    merge_path_entries_with_cwd(groups, cwd.as_deref())
}

/// Static macOS fallback directories in priority order, including the highest
/// installed semver node bin under `~/.nvm` and `~/.fnm`.
fn static_fallback_dirs(home: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = home {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join(".claude/local"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/opt/homebrew/sbin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    if let Some(home) = home {
        dirs.push(home.join("Library/pnpm"));
        dirs.push(home.join("Library/pnpm/bin"));
        dirs.push(home.join(".bun/bin"));
        dirs.push(home.join(".volta/bin"));
        dirs.push(home.join(".asdf/shims"));
        dirs.push(home.join(".local/share/mise/shims"));
        dirs.push(home.join(".npm-global/bin"));
        dirs.push(home.join(".yarn/bin"));
        if let Some(nvm_bin) = highest_semver_bin(&home.join(".nvm/versions/node"), &["bin"]) {
            dirs.push(nvm_bin);
        }
        if let Some(fnm_bin) =
            highest_semver_bin(&home.join(".fnm/node-versions"), &["installation", "bin"])
        {
            dirs.push(fnm_bin);
        }
    }
    dirs
}

/// Picks the child directory under `root` with the highest semver name whose
/// `suffix` subpath exists as a directory.
fn highest_semver_bin(root: &Path, suffix: &[&str]) -> Option<PathBuf> {
    let entries = std::fs::read_dir(root).ok()?;
    let mut best: Option<((u64, u64, u64), PathBuf)> = None;
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some(name) = file_name.to_str() else {
            continue;
        };
        let Some(version) = parse_semver_dir(name) else {
            continue;
        };
        let mut candidate = entry.path();
        for segment in suffix {
            candidate.push(segment);
        }
        if !candidate.is_dir() {
            continue;
        }
        match &best {
            Some((best_version, _)) if *best_version >= version => {}
            _ => best = Some((version, candidate)),
        }
    }
    best.map(|(_, path)| path)
}

fn parse_semver_dir(name: &str) -> Option<(u64, u64, u64)> {
    let trimmed = name
        .trim()
        .strip_prefix('v')
        .or_else(|| name.trim().strip_prefix('V'))
        .unwrap_or(name.trim());
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts
        .next()
        .map(str::parse::<u64>)
        .transpose()
        .ok()?
        .unwrap_or(0);
    let patch = parts
        .next()
        .map(str::parse::<u64>)
        .transpose()
        .ok()?
        .unwrap_or(0);
    Some((major, minor, patch))
}

async fn probe_login_shell_path() -> Option<String> {
    let shell = std::env::var("SHELL")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "/bin/zsh".to_owned());

    let mut command = new_probe_command(&shell, None);
    command
        .args([
            "-ilc",
            r#"printf "__REFLECT_PATH__%s__REFLECT_PATH__" "$PATH""#,
        ])
        .stderr(Stdio::null())
        .env("TERM", "dumb");

    let output = run_probe_with_timeout(command, SHELL_PROBE_TIMEOUT).await?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    extract_sentinel_path(&stdout)
}

#[cfg(test)]
mod tests {
    use super::{
        extract_sentinel_path, find_binary, get_or_probe_shell_path, highest_semver_bin,
        merge_path_entries, merge_path_entries_with_cwd, parse_semver_dir,
    };
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn extracts_path_between_sentinels_ignoring_shell_noise() {
        let noisy = "Last login: Mon Nov 30\nWelcome!\n__REFLECT_PATH__/opt/homebrew/bin:/usr/local/bin__REFLECT_PATH__\nbye\n";
        assert_eq!(
            extract_sentinel_path(noisy).as_deref(),
            Some("/opt/homebrew/bin:/usr/local/bin")
        );
    }

    #[test]
    fn sentinel_extraction_returns_none_when_missing_or_empty() {
        assert_eq!(extract_sentinel_path("/usr/bin:/bin"), None);
        assert_eq!(extract_sentinel_path("__REFLECT_PATH__/usr/bin"), None);
        assert_eq!(
            extract_sentinel_path("__REFLECT_PATH__   __REFLECT_PATH__"),
            None
        );
    }

    #[test]
    fn merges_and_deduplicates_paths_preserving_priority() {
        let merged = merge_path_entries(&[
            vec![
                PathBuf::from("/opt/homebrew/bin"),
                PathBuf::from("/Users/test/.local/bin"),
            ],
            vec![
                PathBuf::from("/Users/test/.local/bin"),
                PathBuf::from("/usr/local/bin"),
                PathBuf::from(""),
            ],
            vec![
                PathBuf::from("/opt/homebrew/bin"),
                PathBuf::from("/usr/bin"),
            ],
        ]);
        assert_eq!(
            merged,
            "/opt/homebrew/bin:/Users/test/.local/bin:/usr/local/bin:/usr/bin"
        );
    }

    #[test]
    fn parses_semver_directory_names() {
        assert_eq!(parse_semver_dir("v22.14.0"), Some((22, 14, 0)));
        assert_eq!(parse_semver_dir("20.11.1"), Some((20, 11, 1)));
        assert_eq!(parse_semver_dir("v23.1.0-nightly"), Some((23, 1, 0)));
        assert_eq!(parse_semver_dir("lts"), None);
    }

    #[test]
    fn selects_highest_semver_node_bin() {
        let temp = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(temp.path().join("v18.20.4/bin")).unwrap();
        std::fs::create_dir_all(temp.path().join("v22.9.0/bin")).unwrap();
        std::fs::create_dir_all(temp.path().join("v22.14.1/bin")).unwrap();
        std::fs::create_dir_all(temp.path().join("v99.0.0")).unwrap(); // no bin/
        std::fs::create_dir_all(temp.path().join("default/bin")).unwrap();

        let best = highest_semver_bin(temp.path(), &["bin"]);
        assert_eq!(best, Some(temp.path().join("v22.14.1/bin")));
    }

    #[test]
    fn find_binary_requires_executable_file() {
        let temp = tempfile::tempdir().expect("tempdir");
        let bin_dir = temp.path().join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();

        let non_exec = bin_dir.join("plain");
        std::fs::write(&non_exec, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&non_exec, std::fs::Permissions::from_mode(0o644)).unwrap();

        let exec = bin_dir.join("tool");
        std::fs::write(&exec, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&exec, std::fs::Permissions::from_mode(0o755)).unwrap();

        let path_str = bin_dir.to_string_lossy().into_owned();
        assert_eq!(find_binary("plain", &path_str), None);
        assert_eq!(find_binary("tool", &path_str), Some(exec));
    }

    #[test]
    fn find_binary_resolves_relative_path_entries_to_absolute() {
        let temp = tempfile::tempdir().expect("tempdir");
        let bin_dir = temp.path().join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();

        let exec = bin_dir.join("rel-tool");
        std::fs::write(&exec, "#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&exec, std::fs::Permissions::from_mode(0o755)).unwrap();

        // Build a genuine relative path from the process cwd to `bin_dir` without
        // mutating the process-global cwd.
        let cwd = std::env::current_dir().expect("cwd");
        let mut relative_dir = PathBuf::new();
        for component in cwd.components() {
            if matches!(component, std::path::Component::Normal(_)) {
                relative_dir.push("..");
            }
        }
        for component in bin_dir.components() {
            if let std::path::Component::Normal(part) = component {
                relative_dir.push(part);
            }
        }
        assert!(!relative_dir.is_absolute());

        let found = find_binary("rel-tool", &relative_dir.to_string_lossy())
            .expect("should find executable via relative PATH entry");
        assert!(
            found.is_absolute(),
            "returned path should be absolute, got {}",
            found.display()
        );

        // Verify the resolved absolute path executes cleanly from an unrelated cwd.
        let other_dir = tempfile::tempdir().expect("other tempdir");
        let status = std::process::Command::new(&found)
            .current_dir(other_dir.path())
            .status()
            .expect("spawn resolved binary");
        assert!(status.success());
    }

    #[test]
    fn merge_path_entries_normalizes_relative_entries_for_env_shebangs() {
        let temp = tempfile::tempdir().expect("tempdir");
        let interp_dir = temp.path().join("interp-bin");
        std::fs::create_dir_all(&interp_dir).unwrap();

        let interp = interp_dir.join("reflect-test-interp");
        std::fs::write(&interp, "#!/bin/sh\necho interp-ok\n").unwrap();
        std::fs::set_permissions(&interp, std::fs::Permissions::from_mode(0o755)).unwrap();

        let script = temp.path().join("cli-wrapper");
        std::fs::write(&script, "#!/usr/bin/env reflect-test-interp\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();

        let merged = merge_path_entries_with_cwd(
            &[
                vec![PathBuf::from("./interp-bin"), PathBuf::from(".")],
                vec![PathBuf::from("/usr/bin"), PathBuf::from("/bin")],
            ],
            Some(temp.path()),
        );
        let parsed: Vec<PathBuf> = std::env::split_paths(&merged).collect();
        assert!(
            parsed.iter().all(|entry| entry.is_absolute()),
            "all merged PATH entries must be absolute, got {merged}"
        );
        assert_eq!(parsed[0], interp_dir);
        assert_eq!(parsed[1], temp.path());

        // Spawn from an unrelated working directory using the merged PATH so
        // `#!/usr/bin/env reflect-test-interp` proves relative PATH normalization.
        let other_dir = tempfile::tempdir().expect("other tempdir");
        let output = std::process::Command::new(&script)
            .current_dir(other_dir.path())
            .env("PATH", &merged)
            .output()
            .expect("spawn shebang script");
        assert!(
            output.status.success(),
            "shebang script failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "interp-ok");
    }

    #[tokio::test]
    async fn shell_path_cache_retries_after_failure_and_caches_success() {
        let cache: Mutex<Option<String>> = Mutex::new(None);
        let calls = AtomicUsize::new(0);

        let failed = get_or_probe_shell_path(&cache, || {
            calls.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        assert_eq!(failed, None);
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        let empty = get_or_probe_shell_path(&cache, || {
            calls.fetch_add(1, Ordering::SeqCst);
            async { Some("   ".to_owned()) }
        })
        .await;
        assert_eq!(empty, None);
        assert_eq!(calls.load(Ordering::SeqCst), 2);

        let succeeded = get_or_probe_shell_path(&cache, || {
            calls.fetch_add(1, Ordering::SeqCst);
            async { Some("/opt/homebrew/bin:/usr/bin".to_owned()) }
        })
        .await;
        assert_eq!(succeeded.as_deref(), Some("/opt/homebrew/bin:/usr/bin"));
        assert_eq!(calls.load(Ordering::SeqCst), 3);

        let cached = get_or_probe_shell_path(&cache, || {
            calls.fetch_add(1, Ordering::SeqCst);
            async { Some("/should/not/be/called".to_owned()) }
        })
        .await;
        assert_eq!(cached.as_deref(), Some("/opt/homebrew/bin:/usr/bin"));
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }
}
