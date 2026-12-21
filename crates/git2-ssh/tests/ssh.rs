//! Fetches and pushes through the system `ssh` against a local `sshd`.
#![cfg(unix)]

use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use git2::{ErrorClass, ErrorCode, FetchOptions, Oid, RemoteCallbacks, Repository};
use tempfile::TempDir;

const IDLE_TIMEOUT: Duration = Duration::from_secs(5);

/// The `ssh` config that every test adds its hosts to.
fn ssh_config() -> &'static Mutex<PathBuf> {
    static CONFIG: OnceLock<Mutex<PathBuf>> = OnceLock::new();
    CONFIG.get_or_init(|| {
        let directory = tempfile::tempdir().unwrap().keep();
        let config = directory.join("config");
        fs::write(&config, "").unwrap();
        let options = git2_ssh::Config {
            program: PathBuf::from("ssh"),
            extra_args: vec!["-F".into(), config.clone().into()],
            connect_timeout: Duration::from_secs(5),
            idle_timeout: IDLE_TIMEOUT,
        };
        // SAFETY: `OnceLock` runs it before the first Git operation of a test.
        unsafe { git2_ssh::register(options) }.unwrap();
        Mutex::new(config)
    })
}

/// Adds `Host <alias>` with `lines` to the shared config.
fn add_host(alias: &str, lines: &[String]) {
    let config = ssh_config().lock().unwrap();
    let mut file = OpenOptions::new().append(true).open(&*config).unwrap();
    writeln!(file, "Host {alias}").unwrap();
    for line in lines {
        writeln!(file, "  {line}").unwrap();
    }
}

fn run(program: &str, arguments: &[&str]) {
    let status = Command::new(program)
        .args(arguments)
        .stdout(Stdio::null())
        .status()
        .unwrap();
    assert!(status.success(), "{program} {arguments:?} failed");
}

fn keygen(path: &Path) {
    run(
        "ssh-keygen",
        &[
            "-q",
            "-t",
            "ed25519",
            "-N",
            "",
            "-f",
            path.to_str().unwrap(),
        ],
    );
}

fn sshd() -> String {
    ["/usr/sbin/sshd", "/usr/bin/sshd"]
        .into_iter()
        .find(|path| Path::new(path).exists())
        .expect("the tests need sshd: install openssh-server")
        .to_owned()
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

#[derive(Default)]
struct Options {
    /// The command that `sshd` runs for the key, instead of the one asked.
    forced_command: Option<&'static str>,
}

/// An `sshd` on 127.0.0.1 that logs the current user in with its own key,
/// and a bare repository `remote.git` with one commit on `main`.
struct Server {
    root: TempDir,
    sshd: Child,
    port: u16,
    head: Oid,
    /// Keeps the aliases of servers apart when a port is used again.
    id: usize,
}

impl Server {
    fn start(options: Options) -> Self {
        // The transport is registered before this test uses libgit2.
        ssh_config();
        let root = tempfile::tempdir().unwrap();
        let path = root.path();
        keygen(&path.join("host_key"));
        keygen(&path.join("client_key"));
        keygen(&path.join("other_key"));
        let client = fs::read_to_string(path.join("client_key.pub")).unwrap();
        let authorized = match options.forced_command {
            Some(command) => format!("command=\"{command}\" {client}"),
            None => client,
        };
        fs::write(path.join("authorized_keys"), authorized).unwrap();
        let port = free_port();
        let host_key = fs::read_to_string(path.join("host_key.pub")).unwrap();
        fs::write(
            path.join("known_hosts"),
            format!("[127.0.0.1]:{port} {host_key}"),
        )
        .unwrap();
        fs::write(path.join("empty_known_hosts"), "").unwrap();
        fs::write(
            path.join("sshd_config"),
            format!(
                "Port {port}\nListenAddress 127.0.0.1\nHostKey \"{}\"\nAuthorizedKeysFile \"{}\"\n\
                 PasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\n\
                 StrictModes no\nPidFile none\nMaxStartups 100\n",
                path.join("host_key").display(),
                path.join("authorized_keys").display(),
            ),
        )
        .unwrap();
        let log = path.join("sshd.log");
        let mut sshd = Command::new(sshd())
            .arg("-D")
            .arg("-E")
            .arg(&log)
            .arg("-f")
            .arg(path.join("sshd_config"))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let start = Instant::now();
        while !answers(port) {
            let exited = sshd.try_wait().unwrap().is_some();
            if exited || start.elapsed() > Duration::from_secs(10) {
                let _ = sshd.kill();
                let _ = sshd.wait();
                panic!(
                    "sshd did not start:\n{}",
                    fs::read_to_string(&log).unwrap_or_default()
                );
            }
            thread::sleep(Duration::from_millis(50));
        }
        let head = commit(
            &Repository::init_bare(path.join("remote.git")).unwrap(),
            "first",
        );
        static NEXT_ID: AtomicUsize = AtomicUsize::new(0);
        Self {
            root,
            sshd,
            port,
            head,
            id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
        }
    }

    /// A host of the shared config that reaches this server with `key` and
    /// `known_hosts`.
    fn host(&self, name: &str, port: u16, key: &str, known_hosts: &str) -> String {
        let user = std::env::var("USER").unwrap();
        self.host_with(
            name,
            key,
            known_hosts,
            &[format!("Port {port}"), format!("User {user}")],
        )
    }

    /// A host of the shared config with `login` lines added.
    fn host_with(&self, name: &str, key: &str, known_hosts: &str, login: &[String]) -> String {
        let alias = format!("{name}-{}", self.id);
        let path = self.root.path();
        let mut lines = vec!["HostName 127.0.0.1".to_owned()];
        lines.extend_from_slice(login);
        add_host(
            &alias,
            &[
                lines,
                vec![
                    format!("IdentityFile \"{}\"", path.join(key).display()),
                    "IdentitiesOnly yes".to_owned(),
                    "IdentityAgent none".to_owned(),
                    format!(
                        "UserKnownHostsFile \"{}\"",
                        path.join(known_hosts).display()
                    ),
                    "GlobalKnownHostsFile /dev/null".to_owned(),
                    "LogLevel ERROR".to_owned(),
                ],
            ]
            .concat(),
        );
        alias
    }

    fn alias(&self) -> String {
        self.host("good", self.port, "client_key", "known_hosts")
    }

    fn remote_path(&self) -> String {
        self.root.path().join("remote.git").display().to_string()
    }

    fn remote(&self) -> Repository {
        Repository::open(self.root.path().join("remote.git")).unwrap()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.sshd.kill();
        let _ = self.sshd.wait();
    }
}

/// Whether an SSH server answers on `port` with its banner.
fn answers(port: u16) -> bool {
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
    let mut banner = [0; 8];
    stream.read_exact(&mut banner).is_ok() && &banner == b"SSH-2.0-"
}

/// Commits an empty tree to `main` and returns the commit.
fn commit(repository: &Repository, message: &str) -> Oid {
    let tree = repository
        .find_tree(repository.treebuilder(None).unwrap().write().unwrap())
        .unwrap();
    let author = git2::Signature::now("Ada", "ada@example.com").unwrap();
    let parent = repository.refname_to_id("refs/heads/main").ok();
    let parents: Vec<_> = parent
        .iter()
        .map(|&id| repository.find_commit(id).unwrap())
        .collect();
    repository
        .commit(
            Some("refs/heads/main"),
            &author,
            &author,
            message,
            &tree,
            &parents.iter().collect::<Vec<_>>(),
        )
        .unwrap()
}

/// Fetches `main` of `url` into a new repository and returns the fetched commit.
fn fetch(url: &str) -> Result<Oid, git2::Error> {
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    repository.remote_anonymous(url)?.fetch(
        &["refs/heads/main:refs/remotes/origin/main"],
        Some(&mut FetchOptions::new()),
        None,
    )?;
    repository.refname_to_id("refs/remotes/origin/main")
}

#[test]
fn fetches_and_pushes() {
    let server = Server::start(Options::default());
    let url = format!("ssh://{}{}", server.alias(), server.remote_path());

    assert_eq!(fetch(&url).unwrap(), server.head);

    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let pushed = commit(&repository, "second");
    repository
        .remote_anonymous(&url)
        .unwrap()
        .push(&["refs/heads/main:refs/heads/pushed"], None)
        .unwrap();
    assert_eq!(
        server.remote().refname_to_id("refs/heads/pushed").unwrap(),
        pushed
    );
}

#[test]
fn fetches_with_the_port_and_user_of_the_url() {
    let server = Server::start(Options::default());
    let alias = server.host_with("bare", "client_key", "known_hosts", &[]);
    let user = std::env::var("USER").unwrap();
    let url = format!(
        "ssh://{user}@{alias}:{}{}",
        server.port,
        server.remote_path()
    );

    assert_eq!(fetch(&url).unwrap(), server.head);
}

#[test]
fn never_asks_the_credentials_callback() {
    let server = Server::start(Options::default());
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let asked = Arc::new(AtomicBool::new(false));
    let mut callbacks = RemoteCallbacks::new();
    let flag = Arc::clone(&asked);
    callbacks.credentials(move |_, _, _| {
        flag.store(true, Ordering::Relaxed);
        Err(git2::Error::from_str("no credentials"))
    });
    let mut options = FetchOptions::new();
    options.remote_callbacks(callbacks);

    repository
        .remote_anonymous(&format!("ssh://{}{}", server.alias(), server.remote_path()))
        .unwrap()
        .fetch(
            &["refs/heads/main:refs/remotes/origin/main"],
            Some(&mut options),
            None,
        )
        .unwrap();

    assert!(!asked.load(Ordering::Relaxed));
}

#[test]
fn pushes_more_than_the_pipes_hold() {
    let server = Server::start(Options::default());
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    // Bytes that do not compress: a chain of hashes.
    let mut data = Vec::new();
    let mut hash = Oid::ZERO_SHA1;
    while data.len() < 2 * 1024 * 1024 {
        hash = Oid::hash_object(git2::ObjectType::Blob, hash.as_bytes()).unwrap();
        data.extend_from_slice(hash.as_bytes());
    }
    let mut tree = repository.treebuilder(None).unwrap();
    tree.insert("large.bin", repository.blob(&data).unwrap(), 0o100_644)
        .unwrap();
    let tree = repository.find_tree(tree.write().unwrap()).unwrap();
    let author = git2::Signature::now("Ada", "ada@example.com").unwrap();
    let pushed = repository
        .commit(
            Some("refs/heads/main"),
            &author,
            &author,
            "large",
            &tree,
            &[],
        )
        .unwrap();

    repository
        .remote_anonymous(&format!("ssh://{}{}", server.alias(), server.remote_path()))
        .unwrap()
        .push(&["refs/heads/main:refs/heads/pushed"], None)
        .unwrap();

    assert_eq!(
        server.remote().refname_to_id("refs/heads/pushed").unwrap(),
        pushed
    );
}

#[test]
fn fetches_an_scp_url_with_a_space_and_a_quote_in_the_path() {
    let server = Server::start(Options::default());
    let path = server.root.path().join("it's a repo!.git");
    fs::rename(server.root.path().join("remote.git"), &path).unwrap();

    let fetched = fetch(&format!("{}:{}", server.alias(), path.display())).unwrap();

    assert_eq!(fetched, server.head);
}

#[test]
fn fails_with_an_auth_error_for_a_refused_key() {
    let server = Server::start(Options::default());
    let alias = server.host("wrong-key", server.port, "other_key", "known_hosts");

    let error = fetch(&format!("ssh://{alias}{}", server.remote_path())).unwrap_err();

    assert_eq!(error.code(), ErrorCode::Auth, "{error}");
    assert_eq!(error.class(), ErrorClass::Ssh);
    assert!(error.message().contains("ssh-add"), "{error}");
}

#[test]
fn fails_with_a_certificate_error_for_an_unknown_host_key() {
    let server = Server::start(Options::default());
    let alias = server.host("unknown", server.port, "client_key", "empty_known_hosts");

    let error = fetch(&format!("ssh://{alias}{}", server.remote_path())).unwrap_err();

    assert_eq!(error.code(), ErrorCode::Certificate, "{error}");
}

#[test]
fn fails_with_a_network_error_when_nothing_listens() {
    let server = Server::start(Options::default());
    let alias = server.host("closed", free_port(), "client_key", "known_hosts");

    let error = fetch(&format!("ssh://{alias}/remote.git")).unwrap_err();

    assert_eq!(error.class(), ErrorClass::Net, "{error}");
}

#[test]
fn reports_the_stderr_of_the_remote() {
    let server = Server::start(Options::default());
    let missing = server.root.path().join("missing.git");

    let error = fetch(&format!("ssh://{}{}", server.alias(), missing.display())).unwrap_err();

    assert!(
        error
            .message()
            .contains("does not appear to be a git repository"),
        "{error}"
    );
}

#[test]
fn stops_a_remote_that_stays_silent() {
    let server = Server::start(Options {
        forced_command: Some("sleep 60"),
    });
    let start = Instant::now();

    let error = fetch(&format!("ssh://{}{}", server.alias(), server.remote_path())).unwrap_err();

    assert_eq!(error.class(), ErrorClass::Net, "{error}");
    assert!(start.elapsed() < IDLE_TIMEOUT + Duration::from_secs(5));
}

#[test]
fn refuses_a_host_that_ssh_reads_as_an_option() {
    ssh_config();
    let root = tempfile::tempdir().unwrap();
    let marker = root.path().join("pwned");

    let error = fetch(&format!(
        "ssh://-oProxyCommand=touch%20{}/remote.git",
        marker.display()
    ))
    .unwrap_err();

    assert!(error.message().contains("not an SSH remote"), "{error}");
    assert!(!marker.exists());
}
