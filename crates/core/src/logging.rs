//! The log sinks of a shell without `tauri-plugin-log`: stderr, a
//! size-rotated `reflect.log`, and logcat on Android. With no `tracing`
//! subscriber installed, the `tracing` crate's `log` feature turns every
//! event into a `log` record.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

use log::{Level, LevelFilter, Log, Metadata, Record};

/// The active log file.
const FILE_NAME: &str = "reflect.log";

/// `reflect.log` rotates once it reaches this size.
pub const MAX_FILE_SIZE: u64 = 5 * 1024 * 1024;

/// Rotated files to keep next to the active one.
pub const MAX_ROTATED_FILES: usize = 4;

/// The logger of this process. The `log` crate takes one logger for the life
/// of the process.
static LOGGER: OnceLock<Logger> = OnceLock::new();

/// Installs the logger: stderr (and logcat on Android) plus
/// `<log_dir>/reflect.log`, or without the file when there is no directory or
/// the file cannot be opened. The first call installs it. A later call gives a
/// logger without a file its file.
pub fn init(log_dir: Option<&Path>) {
    let mut installed = false;
    let logger = LOGGER.get_or_init(|| {
        installed = true;
        Logger {
            level: level_from_env(std::env::var("RUST_LOG").ok().as_deref()),
            file: Mutex::new(None),
        }
    });
    if installed && log::set_logger(logger).is_ok() {
        log::set_max_level(logger.level);
    }
    let Some(log_dir) = log_dir else { return };
    let opened = {
        let mut file = logger.file.lock().unwrap_or_else(PoisonError::into_inner);
        if file.is_some() {
            return;
        }
        *file = LogFile::open(log_dir, MAX_FILE_SIZE).ok();
        file.is_some()
    };
    if opened {
        tracing::info!("logging started");
    } else {
        tracing::warn!("log file unavailable; logging to stderr only");
    }
}

/// Writes one line of the host or the web app under the target `host`. A
/// line break in `message` becomes a space, so one call is one line.
pub fn write(level: Level, message: &str) {
    let message = message.replace(['\r', '\n'], " ");
    log::log!(target: "host", level, "{message}");
}

/// `RUST_LOG` as one global level (`debug`, `warn`, ...), `info` otherwise.
/// Per-target directives (`reflect_open::git=debug`) are not supported.
pub fn level_from_env(value: Option<&str>) -> LevelFilter {
    value
        .and_then(|value| value.trim().parse().ok())
        .unwrap_or(LevelFilter::Info)
}

struct Logger {
    level: LevelFilter,
    file: Mutex<Option<LogFile>>,
}

impl Log for Logger {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        metadata.level() <= self.level
    }

    fn log(&self, record: &Record<'_>) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let now = jiff::Timestamp::now();
        let line = format!(
            "{}[{}][{}] {}\n",
            now.strftime("[%Y-%m-%d][%H:%M:%S]"),
            record.target(),
            record.level(),
            record.args()
        );
        eprint!("{line}");
        #[cfg(target_os = "android")]
        write_logcat(
            record.level(),
            &format!("[{}] {}", record.target(), record.args()),
        );
        let mut file = self.file.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(file) = file.as_mut() {
            // A failed write must not fail the caller; stderr has the line.
            let _ = file.write(&line, &now.strftime("%Y-%m-%d_%H-%M-%S").to_string());
        }
    }

    fn flush(&self) {
        let mut file = self.file.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(file) = file.as_mut() {
            let _ = file.file.flush();
        }
    }
}

/// Writes `line` to logcat under the tag `Reflect`.
#[cfg(target_os = "android")]
fn write_logcat(level: Level, line: &str) {
    use std::ffi::{CString, c_char};

    #[link(name = "log")]
    unsafe extern "C" {
        fn __android_log_write(priority: i32, tag: *const c_char, text: *const c_char) -> i32;
    }
    // The `android_LogPriority` values.
    let priority = match level {
        Level::Error => 6,
        Level::Warn => 5,
        Level::Info => 4,
        Level::Debug | Level::Trace => 3,
    };
    if let Ok(text) = CString::new(line) {
        // SAFETY: both pointers are NUL-terminated strings that outlive the call.
        unsafe { __android_log_write(priority, c"Reflect".as_ptr(), text.as_ptr()) };
    }
}

/// `reflect.log` in one directory, with its size.
struct LogFile {
    dir: PathBuf,
    file: File,
    size: u64,
    max_size: u64,
}

impl LogFile {
    fn open(dir: &Path, max_size: u64) -> std::io::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join(FILE_NAME))?;
        let size = file.metadata()?.len();
        Ok(Self {
            dir: dir.to_path_buf(),
            file,
            size,
            max_size,
        })
    }

    /// Appends `line`. A file that would pass the size limit first becomes
    /// `reflect_<stamp>.log`, and only the newest rotated files stay.
    fn write(&mut self, line: &str, stamp: &str) -> std::io::Result<()> {
        if self.size > 0 && self.size + line.len() as u64 > self.max_size {
            self.rotate(stamp)?;
        }
        self.file.write_all(line.as_bytes())?;
        self.size += line.len() as u64;
        Ok(())
    }

    fn rotate(&mut self, stamp: &str) -> std::io::Result<()> {
        self.file.flush()?;
        let mut rotated = self.dir.join(format!("reflect_{stamp}.log"));
        let mut suffix = 1;
        while rotated.exists() {
            rotated = self.dir.join(format!("reflect_{stamp}_{suffix}.log"));
            suffix += 1;
        }
        std::fs::rename(self.dir.join(FILE_NAME), rotated)?;
        *self = Self::open(&self.dir, self.max_size)?;

        let mut old: Vec<PathBuf> = std::fs::read_dir(&self.dir)?
            .filter_map(|entry| Some(entry.ok()?.path()))
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("reflect_") && name.ends_with(".log"))
            })
            .collect();
        // The names sort by time only while the stamps differ, so the
        // modification time decides first.
        old.sort_by_cached_key(|path| {
            let modified = path.metadata().and_then(|meta| meta.modified()).ok();
            (modified, path.clone())
        });
        let excess = old.len().saturating_sub(MAX_ROTATED_FILES);
        for path in old.into_iter().take(excess) {
            let _ = std::fs::remove_file(path);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_from_env_parses_one_level_or_defaults_to_info() {
        assert_eq!(level_from_env(None), LevelFilter::Info);
        assert_eq!(level_from_env(Some("debug")), LevelFilter::Debug);
        assert_eq!(level_from_env(Some("WARN")), LevelFilter::Warn);
        assert_eq!(level_from_env(Some("core=debug")), LevelFilter::Info);
    }

    #[test]
    fn log_file_appends_and_keeps_the_newest_rotated_files() {
        let dir = tempfile::tempdir().unwrap();
        let logs = dir.path().join("logs");
        let mut file = LogFile::open(&logs, 10).unwrap();
        for stamp in ["a", "b", "c", "d", "e", "f"] {
            file.write("12345678\n", stamp).unwrap();
        }
        drop(file);

        let mut names: Vec<String> = std::fs::read_dir(&logs)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "reflect.log",
                "reflect_c.log",
                "reflect_d.log",
                "reflect_e.log",
                "reflect_f.log"
            ]
        );
        assert_eq!(
            std::fs::read_to_string(logs.join("reflect.log")).unwrap(),
            "12345678\n"
        );

        let mut reopened = LogFile::open(&logs, 100).unwrap();
        reopened.write("more\n", "g").unwrap();
        assert_eq!(
            std::fs::read_to_string(logs.join("reflect.log")).unwrap(),
            "12345678\nmore\n"
        );
    }
}
