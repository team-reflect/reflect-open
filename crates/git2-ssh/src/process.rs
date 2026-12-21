//! One `ssh` child: its pipes, its timeouts, and the meaning of its errors.

use std::ffi::OsString;
use std::io::{self, Read, Write};
use std::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use git2::{Error, ErrorClass, ErrorCode};

use crate::command::Remote;
use crate::transport::Config;

/// The most stderr that an error message keeps: its end.
const STDERR_TAIL_BYTES: usize = 4 * 1024;

/// How long a closed `ssh` gets to exit before it is killed.
const EXIT_WAIT: Duration = Duration::from_secs(2);

/// How long the stderr of an exited `ssh` may take to arrive.
const STDERR_WAIT: Duration = Duration::from_millis(500);

const CHUNK_BYTES: usize = 64 * 1024;

/// What a libgit2 callback reports.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Failure {
    /// The user can fix it: a key, the agent, or the `ssh` program.
    Auth(String),
    /// The host key is unknown or changed.
    Certificate(String),
    /// No answer arrived.
    Network(String),
    /// Anything else, with the stderr of `ssh`.
    Ssh(String),
}

impl From<Failure> for Error {
    fn from(failure: Failure) -> Self {
        let (code, class, message) = match failure {
            Failure::Auth(message) => (ErrorCode::Auth, ErrorClass::Ssh, message),
            Failure::Certificate(message) => (ErrorCode::Certificate, ErrorClass::Ssh, message),
            Failure::Network(message) => (ErrorCode::GenericError, ErrorClass::Net, message),
            Failure::Ssh(message) => (ErrorCode::GenericError, ErrorClass::Ssh, message),
        };
        Self::new(code, class, message)
    }
}

pub(crate) struct Process {
    child: Child,
    /// Chunks for the stdin of `ssh`. Dropping it closes stdin.
    stdin: Option<Sender<Vec<u8>>>,
    /// One answer per chunk, once it is written.
    written: Receiver<io::Result<()>>,
    stdout: Receiver<io::Result<Vec<u8>>>,
    /// Read from `stdout`, not yet given to libgit2.
    pending: Vec<u8>,
    stderr: Arc<Mutex<Vec<u8>>>,
    /// Closed when stderr ends.
    stderr_done: Receiver<()>,
    idle_timeout: Duration,
    remote: Remote,
}

impl Process {
    pub(crate) fn spawn(
        config: &Config,
        arguments: Vec<OsString>,
        remote: &Remote,
    ) -> Result<Self, Failure> {
        let mut child = Command::new(&config.program)
            .args(arguments)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| match error.kind() {
                io::ErrorKind::NotFound => Failure::Auth(format!(
                    "{} is not installed: install the OpenSSH client",
                    config.program.display()
                )),
                _ => Failure::Ssh(format!("cannot run {}: {error}", config.program.display())),
            })?;
        let (Some(stdin_pipe), Some(stdout), Some(stderr_pipe)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            unreachable!("every pipe is requested");
        };
        let pipes = match Pipes::start(stdin_pipe, stdout, stderr_pipe) {
            Ok(pipes) => pipes,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Failure::Ssh(error.to_string()));
            }
        };
        Ok(Self {
            child,
            stdin: Some(pipes.stdin),
            written: pipes.written,
            stdout: pipes.stdout,
            pending: Vec::new(),
            stderr: pipes.stderr,
            stderr_done: pipes.stderr_done,
            idle_timeout: config.idle_timeout,
            remote: remote.clone(),
        })
    }

    /// Waits until `pending` holds output. It stays empty at the end of the
    /// output of an `ssh` that succeeded.
    pub(crate) fn wait_for_output(&mut self) -> Result<(), Failure> {
        if self.pending.is_empty() {
            match self.stdout.recv_timeout(self.idle_timeout) {
                Ok(Ok(chunk)) if !chunk.is_empty() => self.pending = chunk,
                Ok(Ok(_)) | Err(RecvTimeoutError::Disconnected) => return self.ended(),
                Ok(Err(error)) => return Err(self.failed(Some(error))),
                Err(RecvTimeoutError::Timeout) => return Err(self.stalled("sent nothing")),
            }
        }
        Ok(())
    }

    /// Reads at most `buffer.len()` bytes. `Ok(0)` is the end of the output
    /// of an `ssh` that succeeded.
    pub(crate) fn receive(&mut self, buffer: &mut [u8]) -> Result<usize, Failure> {
        self.wait_for_output()?;
        let read = buffer.len().min(self.pending.len());
        buffer[..read].copy_from_slice(&self.pending[..read]);
        self.pending.drain(..read);
        Ok(read)
    }

    /// Writes `data` in chunks, so the idle timeout bounds each chunk, not
    /// the whole buffer.
    pub(crate) fn send(&mut self, data: &[u8]) -> Result<(), Failure> {
        for chunk in data.chunks(CHUNK_BYTES) {
            self.write_chunk(chunk)?;
        }
        Ok(())
    }

    fn write_chunk(&mut self, chunk: &[u8]) -> Result<(), Failure> {
        let sent = self
            .stdin
            .as_ref()
            .is_some_and(|stdin| stdin.send(chunk.to_vec()).is_ok());
        let written = if sent {
            match self.written.recv_timeout(self.idle_timeout) {
                Ok(written) => written,
                Err(RecvTimeoutError::Timeout) => return Err(self.stalled("took nothing")),
                Err(RecvTimeoutError::Disconnected) => Err(io::ErrorKind::BrokenPipe.into()),
            }
        } else {
            Err(io::ErrorKind::BrokenPipe.into())
        };
        written.map_err(|error| self.failed(Some(error)))
    }

    /// Kills `ssh`, whose remote made no progress for the idle timeout.
    fn stalled(&mut self, what: &str) -> Failure {
        // Later writes fail at once, and never take the answer of this one.
        self.stdin = None;
        let _ = self.child.kill();
        Failure::Network(format!(
            "{} {what} for {} seconds",
            self.remote.host,
            self.idle_timeout.as_secs()
        ))
    }

    /// The output ended: an error unless `ssh` exited with success.
    fn ended(&mut self) -> Result<(), Failure> {
        match self.wait(EXIT_WAIT) {
            Some(status) if status.success() => Ok(()),
            _ => Err(self.failed(None)),
        }
    }

    /// Explains why `ssh` stopped, from its stderr.
    fn failed(&mut self, error: Option<io::Error>) -> Failure {
        let status = self.wait(EXIT_WAIT);
        let _ = self.stderr_done.recv_timeout(STDERR_WAIT);
        let stderr = self
            .stderr
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        let stderr: String = String::from_utf8_lossy(&stderr)
            .chars()
            .filter(|&c| c == '\n' || !(c.is_control() || is_format(c)))
            .collect();
        classify(&drop_notices(&stderr), status, error, &self.remote)
    }

    /// Waits up to `limit` for `ssh` to exit.
    fn wait(&mut self, limit: Duration) -> Option<ExitStatus> {
        let start = Instant::now();
        loop {
            match self.child.try_wait() {
                Ok(Some(status)) => return Some(status),
                Ok(None) if start.elapsed() < limit => thread::sleep(Duration::from_millis(50)),
                _ => return None,
            }
        }
    }
}

/// The threads that move the data of the pipes of `ssh`.
struct Pipes {
    stdin: Sender<Vec<u8>>,
    written: Receiver<io::Result<()>>,
    stdout: Receiver<io::Result<Vec<u8>>>,
    stderr: Arc<Mutex<Vec<u8>>>,
    stderr_done: Receiver<()>,
}

impl Pipes {
    fn start(
        mut stdin_pipe: ChildStdin,
        mut stdout: ChildStdout,
        mut stderr_pipe: ChildStderr,
    ) -> io::Result<Self> {
        // A writer thread lets a write that `ssh` does not take time out.
        let (stdin, chunks) = mpsc::channel::<Vec<u8>>();
        let (answer, written) = mpsc::channel();
        thread::Builder::new()
            .name("git2-ssh stdin".to_owned())
            .spawn(move || {
                for chunk in chunks {
                    if answer.send(stdin_pipe.write_all(&chunk)).is_err() {
                        return;
                    }
                }
            })?;

        // A bounded channel stops the reader when libgit2 reads slowly.
        let (sender, stdout_chunks) = mpsc::sync_channel(4);
        thread::Builder::new()
            .name("git2-ssh stdout".to_owned())
            .spawn(move || {
                loop {
                    let mut chunk = vec![0; CHUNK_BYTES];
                    let read = stdout.read(&mut chunk).map(|read| {
                        chunk.truncate(read);
                        chunk
                    });
                    let end = !matches!(&read, Ok(chunk) if !chunk.is_empty());
                    if sender.send(read).is_err() || end {
                        return;
                    }
                }
            })?;

        let stderr = Arc::new(Mutex::new(Vec::new()));
        let (done, stderr_done) = mpsc::channel();
        let tail = stderr.clone();
        thread::Builder::new()
            .name("git2-ssh stderr".to_owned())
            .spawn(move || {
                let mut chunk = [0; 4096];
                while let Ok(read @ 1..) = stderr_pipe.read(&mut chunk) {
                    let mut tail = tail.lock().unwrap_or_else(|poison| poison.into_inner());
                    tail.extend_from_slice(&chunk[..read]);
                    let excess = tail.len().saturating_sub(STDERR_TAIL_BYTES);
                    tail.drain(..excess);
                }
                drop(done);
            })?;

        Ok(Self {
            stdin,
            written,
            stdout: stdout_chunks,
            stderr,
            stderr_done,
        })
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        // EOF on stdin ends the remote Git and then `ssh`.
        drop(self.stdin.take());
        if self.wait(EXIT_WAIT).is_none() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

/// A character that changes how text around it shows: the bidirectional
/// controls and the zero-width characters.
fn is_format(c: char) -> bool {
    matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

/// Drops the notices that OpenSSH prints on a working connection, as a
/// newly added host key or a weak key exchange.
fn drop_notices(stderr: &str) -> String {
    stderr
        .lines()
        .filter(|line| !(line.starts_with("** ") || line.starts_with("Warning: Permanently added")))
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_owned()
}

/// The failure that the stderr of `ssh` describes.
fn classify(
    stderr: &str,
    status: Option<ExitStatus>,
    error: Option<io::Error>,
    remote: &Remote,
) -> Failure {
    let broken_pipe = error
        .as_ref()
        .is_some_and(|error| error.kind() == io::ErrorKind::BrokenPipe);
    let detail = match (stderr.is_empty(), status, error) {
        (false, _, _) => stderr.to_owned(),
        (true, Some(status), _) => match status.code() {
            Some(code) => format!("ssh exited with code {code}"),
            None => format!("ssh stopped: {status}"),
        },
        (true, None, Some(error)) => error.to_string(),
        (true, None, None) => "ssh stopped".to_owned(),
    };
    let lowered = stderr.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|needle| lowered.contains(needle));
    // OpenSSH ends the line with the methods it tried, as `(publickey)`.
    if has(&["permission denied (", "too many authentication failures"]) {
        Failure::Auth(format!(
            "{detail}\nAdd the right key with `ssh-add`, then check that `ssh -T {}` works",
            remote.login()
        ))
    } else if has(&["remote host identification has changed"]) {
        Failure::Certificate(format!(
            "{detail}\nThe host key changed: confirm the new key with the owner of the host, then remove the old one with the `ssh-keygen` command above"
        ))
    } else if has(&["host key verification failed"]) {
        Failure::Certificate(format!(
            "{detail}\nConnect once with `ssh {}` in a terminal to check and accept the host key",
            remote.login()
        ))
    } else if stderr.is_empty()
        || broken_pipe
        || has(&[
            "could not resolve hostname",
            "connection timed out",
            "operation timed out",
            "connection refused",
            "network is unreachable",
            "no route to host",
            "connection closed by",
            "closed by remote host",
            "not responding",
            "connection reset",
            "broken pipe",
        ])
    {
        Failure::Network(detail)
    } else {
        Failure::Ssh(detail)
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::process::Command;

    use super::*;

    #[test]
    fn classifies_the_errors_of_ssh() {
        let cases = [
            ("git@host: Permission denied (publickey).", "Auth"),
            (
                "error: unable to create temporary file: Permission denied",
                "Ssh",
            ),
            (
                "Received disconnect: Too many authentication failures",
                "Auth",
            ),
            ("Host key verification failed.", "Certificate"),
            (
                "@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@",
                "Certificate",
            ),
            (
                "ssh: Could not resolve hostname nowhere: nodename nor servname",
                "Network",
            ),
            (
                "ssh: connect to host h port 22: Connection refused",
                "Network",
            ),
            (
                "ssh: connect to host h port 22: Operation timed out",
                "Network",
            ),
            ("Connection closed by 1.2.3.4 port 22", "Network"),
            ("Connection to github.com closed by remote host.", "Network"),
            ("Timeout, server github.com not responding.", "Network"),
            ("", "Network"),
            (
                "fatal: '/missing.git' does not appear to be a git repository",
                "Ssh",
            ),
        ];
        for (stderr, expected) in cases {
            let kind = match classify(stderr, None, None, &Remote::parse("h:x").unwrap()) {
                Failure::Auth(_) => "Auth",
                Failure::Certificate(_) => "Certificate",
                Failure::Network(_) => "Network",
                Failure::Ssh(_) => "Ssh",
            };
            assert_eq!(kind, expected, "{stderr}");
        }
    }

    #[test]
    fn names_the_fix_of_a_refused_key() {
        let remote = Remote::parse("ssh://gitea@host:2222/repo").unwrap();
        let Failure::Auth(message) =
            classify("Permission denied (publickey).", None, None, &remote)
        else {
            panic!("not an auth failure");
        };
        assert!(message.contains("ssh -T -p 2222 gitea@host"), "{message}");
    }

    #[test]
    fn names_the_fix_of_a_changed_host_key() {
        let remote = Remote::parse("ssh://host:2222/repo").unwrap();
        let stderr =
            "WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.";
        let Failure::Certificate(message) = classify(stderr, None, None, &remote) else {
            panic!("not a certificate failure");
        };
        assert!(message.contains("`ssh-keygen` command above"), "{message}");
    }

    #[test]
    fn drops_the_notices_of_a_working_connection() {
        let stderr = "Warning: Permanently added 'host' (ED25519) to the list of known hosts.\n** WARNING: connection is not using a post-quantum key exchange algorithm.\nfatal: not a repository";
        assert_eq!(drop_notices(stderr), "fatal: not a repository");
    }

    #[test]
    fn reports_a_missing_program() {
        let config = Config {
            program: PathBuf::from("/nonexistent/ssh"),
            extra_args: Vec::new(),
            connect_timeout: Duration::from_secs(1),
            idle_timeout: Duration::from_secs(1),
        };

        let failure = Process::spawn(&config, Vec::new(), &Remote::parse("h:x").unwrap())
            .err()
            .unwrap();

        assert!(
            matches!(&failure, Failure::Auth(message) if message.contains("OpenSSH")),
            "{failure:?}"
        );
    }

    fn shell(script: &str, idle_timeout: Duration) -> Process {
        let config = Config {
            program: PathBuf::from("/bin/sh"),
            extra_args: Vec::new(),
            connect_timeout: Duration::from_secs(1),
            idle_timeout,
        };
        Process::spawn(
            &config,
            vec!["-c".into(), script.into()],
            &Remote::parse("h:x").unwrap(),
        )
        .unwrap()
    }

    fn sleeper(idle_timeout: Duration) -> Process {
        // `exec` leaves no shell between the process and `sleep`.
        shell("exec sleep 60", idle_timeout)
    }

    fn is_running(pid: u32) -> bool {
        Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stderr(Stdio::null())
            .status()
            .unwrap()
            .success()
    }

    #[test]
    fn kills_a_child_that_outlives_the_stream() {
        let process = sleeper(Duration::from_secs(30));
        let pid = process.child.id();
        let start = Instant::now();

        drop(process);

        assert!(start.elapsed() < Duration::from_secs(3));
        assert!(!is_running(pid));
    }

    #[test]
    fn fails_with_a_network_error_when_the_child_stays_silent() {
        let mut process = sleeper(Duration::from_millis(200));

        let failure = process.receive(&mut [0; 16]).unwrap_err();

        assert!(matches!(failure, Failure::Network(_)), "{failure:?}");
    }

    #[test]
    fn fails_with_a_network_error_when_the_child_takes_no_input() {
        let mut process = sleeper(Duration::from_millis(200));

        // More than a pipe holds.
        let failure = process.send(&vec![0; 1024 * 1024]).unwrap_err();

        assert!(
            matches!(&failure, Failure::Network(message) if message.contains("took nothing")),
            "{failure:?}"
        );
    }

    #[test]
    fn keeps_only_plain_text_of_the_stderr() {
        let mut process = shell(
            "printf 'bad\\033[31m red\\342\\200\\256 text\\n' >&2; exit 1",
            Duration::from_secs(5),
        );

        let failure = process.receive(&mut [0; 16]).unwrap_err();

        assert_eq!(failure, Failure::Ssh("bad[31m red text".to_owned()));
    }
}
