//! Fetches and pushes through `git http-backend` behind a local HTTP server.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, Once};
use std::thread;

use git2::{
    Cred, ErrorClass, ErrorCode, FetchOptions, ObjectType, Oid, PushOptions, RemoteCallbacks,
    RemoteRedirect, Repository,
};
use tempfile::TempDir;

const USERNAME: &str = "ada";
const PASSWORD: &str = "secret";
/// `ada:secret` in Base64.
const AUTHORIZATION: &str = "Basic YWRhOnNlY3JldA==";

fn register() {
    static REGISTER: Once = Once::new();
    // SAFETY: `Once` runs it before the first Git operation of a test.
    REGISTER.call_once(|| unsafe {
        let agent = ureq::Agent::config_builder()
            .proxy(None)
            .build()
            .new_agent();
        git2_rustls::register(agent).unwrap();
    });
}

#[derive(Clone, Default)]
struct Options {
    /// Answers `401` to a request without the test credentials.
    private: bool,
    /// Redirects `/old/…` to `/…`.
    moved: bool,
    /// Redirects every request to the same path of this server.
    moved_to: Option<String>,
    /// Asks for a token instead of a username and a password.
    bearer: bool,
    /// Answers `403` to every request.
    forbidden: bool,
    /// Answers `413` to a chunked request that waits for `100 Continue`.
    refuses_chunks: bool,
    /// Answers `401` to a POST without the test credentials.
    private_posts: bool,
}

/// One request line and its lowercase `name: value` headers, as the server
/// received them.
type Requests = Arc<Mutex<Vec<(String, Vec<String>)>>>;

/// A bare repository `remote.git` with one commit on `main`, served over HTTP.
struct Server {
    root: TempDir,
    url: String,
    head: Oid,
    requests: Requests,
}

impl Server {
    fn start(options: Options) -> Self {
        register();
        let root = tempfile::tempdir().unwrap();
        let head = commit(
            &Repository::init_bare(root.path().join("remote.git")).unwrap(),
            "first",
        );
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let requests = Requests::default();
        let (projects, seen) = (root.path().to_owned(), requests.clone());
        thread::spawn(move || {
            for stream in listener.incoming() {
                answer(stream.unwrap(), &projects, &options, &seen);
            }
        });
        Self {
            root,
            url,
            head,
            requests,
        }
    }

    fn remote(&self) -> Repository {
        Repository::open(self.root.path().join("remote.git")).unwrap()
    }

    fn request_lines(&self) -> Vec<String> {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .map(|(line, _)| line.clone())
            .collect()
    }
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

/// Reads one request and answers it with `git http-backend`.
fn answer(mut stream: TcpStream, projects: &Path, options: &Options, requests: &Requests) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    let request_line = line.trim_end().trim_end_matches(" HTTP/1.1").to_owned();
    let (method, target) = request_line.split_once(' ').unwrap();
    let mut headers = Vec::new();
    loop {
        line.clear();
        reader.read_line(&mut line).unwrap();
        let Some((name, value)) = line.trim_end().split_once(": ") else {
            break;
        };
        headers.push((name.to_ascii_lowercase(), value.to_owned()));
    }
    let header = |name: &str| {
        headers
            .iter()
            .find(|(key, _)| key == name)
            .map_or("", |(_, value)| value)
    };
    let recorded = headers
        .iter()
        .map(|(name, value)| format!("{name}: {value}"))
        .collect();
    requests
        .lock()
        .unwrap()
        .push((request_line.clone(), recorded));
    if options.refuses_chunks
        && header("transfer-encoding") == "chunked"
        && header("expect") == "100-continue"
    {
        let _ = stream.write_all(
            b"HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
        return;
    }
    if header("expect") == "100-continue" {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
    }
    let body = if header("transfer-encoding") == "chunked" {
        read_chunks(&mut reader)
    } else {
        let mut body = vec![0; header("content-length").parse().unwrap_or(0)];
        reader.read_exact(&mut body).unwrap();
        body
    };

    let response = if options.forbidden {
        b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n".to_vec()
    } else if (options.private || (options.private_posts && method == "POST"))
        && header("authorization") != AUTHORIZATION
    {
        let scheme = if options.bearer { "Bearer" } else { "Basic" };
        format!(
            "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: {scheme} realm=\"test\"\r\nContent-Length: 0\r\n"
        )
        .into_bytes()
    } else if let Some(server) = &options.moved_to {
        format!("HTTP/1.1 302 Found\r\nLocation: {server}{target}\r\nContent-Length: 0\r\n")
            .into_bytes()
    } else if let Some(moved) = target.strip_prefix("/old").filter(|_| options.moved) {
        // Without the query, as most servers redirect.
        let moved = moved.split('?').next().unwrap();
        format!("HTTP/1.1 301 Moved Permanently\r\nLocation: {moved}\r\nContent-Length: 0\r\n")
            .into_bytes()
    } else {
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        let mut backend = Command::new("git")
            .arg("http-backend")
            .env("GIT_PROJECT_ROOT", projects)
            .env("GIT_HTTP_EXPORT_ALL", "1")
            .env("REMOTE_USER", USERNAME)
            .env("REQUEST_METHOD", method)
            .env("PATH_INFO", path)
            .env("QUERY_STRING", query)
            .env("CONTENT_TYPE", header("content-type"))
            .env("CONTENT_LENGTH", body.len().to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        backend.stdin.take().unwrap().write_all(&body).unwrap();
        let output = backend.wait_with_output().unwrap();
        assert!(output.status.success(), "git http-backend failed");
        let output = output.stdout;
        // The CGI output is the headers, an empty line and the body.
        let split = output
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .unwrap();
        let (cgi_headers, cgi_body) = (&output[..split], &output[split + 4..]);
        let status = String::from_utf8_lossy(cgi_headers)
            .lines()
            .find_map(|line| line.strip_prefix("Status: ").map(str::to_owned))
            .unwrap_or_else(|| "200 OK".to_owned());
        let mut response = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\n",
            cgi_body.len()
        )
        .into_bytes();
        response.extend_from_slice(cgi_headers);
        response.extend_from_slice(b"\r\n");
        let mut response = [response, b"Connection: close\r\n\r\n".to_vec()].concat();
        response.extend_from_slice(cgi_body);
        return stream.write_all(&response).unwrap();
    };
    stream
        .write_all(&[response, b"Connection: close\r\n\r\n".to_vec()].concat())
        .unwrap();
}

/// Reads a chunked request body.
fn read_chunks(reader: &mut impl BufRead) -> Vec<u8> {
    let mut body = Vec::new();
    let mut line = String::new();
    loop {
        line.clear();
        reader.read_line(&mut line).unwrap();
        let size = usize::from_str_radix(line.trim_end(), 16).unwrap();
        let start = body.len();
        // The data and its line end.
        body.resize(start + size + 2, 0);
        reader.read_exact(&mut body[start..]).unwrap();
        body.truncate(start + size);
        if size == 0 {
            return body;
        }
    }
}

fn credentials<'a>() -> RemoteCallbacks<'a> {
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_, _, _| Cred::userpass_plaintext(USERNAME, PASSWORD));
    callbacks
}

/// Fetches `main` of `url` into a new repository and returns the fetched commit.
fn fetch(url: &str, callbacks: RemoteCallbacks<'_>) -> Result<Oid, git2::Error> {
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let mut options = FetchOptions::new();
    options.remote_callbacks(callbacks);
    repository.remote_anonymous(url)?.fetch(
        &["refs/heads/main:refs/remotes/origin/main"],
        Some(&mut options),
        None,
    )?;
    repository.refname_to_id("refs/remotes/origin/main")
}

#[test]
fn fetches_a_public_remote() {
    let server = Server::start(Options::default());

    let fetched = fetch(
        &format!("{}/remote.git", server.url),
        RemoteCallbacks::new(),
    )
    .unwrap();

    assert_eq!(fetched, server.head);
    let requests = server.requests.lock().unwrap();
    assert_eq!(
        requests[0].0,
        "GET /remote.git/info/refs?service=git-upload-pack"
    );
    assert_eq!(requests[1].0, "POST /remote.git/git-upload-pack");
    assert!(
        requests[0]
            .1
            .iter()
            .any(|header| header.starts_with("user-agent: git/2.0 (git2-rustls "))
    );
}

#[test]
fn sends_the_custom_headers() {
    let server = Server::start(Options::default());
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let mut options = FetchOptions::new();
    options.custom_headers(&["X-Graph: notes"]);

    repository
        .remote_anonymous(&format!("{}/remote.git", server.url))
        .unwrap()
        .fetch(&["refs/heads/main"], Some(&mut options), None)
        .unwrap();

    let requests = server.requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    for (_, headers) in requests.iter() {
        assert!(headers.contains(&"x-graph: notes".to_owned()));
    }
}

#[test]
fn fetches_a_private_remote_with_the_credentials_of_the_callback() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });

    let fetched = fetch(&format!("{}/remote.git", server.url), credentials()).unwrap();

    assert_eq!(fetched, server.head);
    assert_eq!(
        server.request_lines(),
        [
            "GET /remote.git/info/refs?service=git-upload-pack",
            "GET /remote.git/info/refs?service=git-upload-pack",
            "POST /remote.git/git-upload-pack",
        ]
    );
}

#[test]
fn fails_with_an_auth_error_without_a_credentials_callback() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });

    let error = fetch(
        &format!("{}/remote.git", server.url),
        RemoteCallbacks::new(),
    )
    .unwrap_err();

    assert_eq!(error.code(), ErrorCode::Auth);
    assert_eq!(error.class(), ErrorClass::Http);
}

#[test]
fn returns_the_error_of_the_credentials_callback() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_, _, _| {
        Err(git2::Error::new(
            ErrorCode::Auth,
            ErrorClass::Callback,
            "no token",
        ))
    });

    let error = fetch(&format!("{}/remote.git", server.url), callbacks).unwrap_err();

    assert_eq!(error.code(), ErrorCode::Auth);
    assert_eq!(error.message(), "no token");
}

#[test]
fn pushes_a_commit_to_a_private_remote() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let pushed = commit(&repository, "second");
    let mut options = PushOptions::new();
    options.remote_callbacks(credentials());

    repository
        .remote_anonymous(&format!("{}/remote.git", server.url))
        .unwrap()
        .push(&["refs/heads/main:refs/heads/pushed"], Some(&mut options))
        .unwrap();

    assert_eq!(
        server.remote().refname_to_id("refs/heads/pushed").unwrap(),
        pushed
    );
    assert_eq!(
        server.request_lines(),
        [
            "GET /remote.git/info/refs?service=git-receive-pack",
            "GET /remote.git/info/refs?service=git-receive-pack",
            "POST /remote.git/git-receive-pack",
        ]
    );
    let requests = server.requests.lock().unwrap();
    assert!(
        !requests[2]
            .1
            .iter()
            .any(|header| header.starts_with("transfer-encoding"))
    );
}

/// Commits a blob of `size` bytes that do not compress, on top of `main`.
fn commit_large_blob(repository: &Repository, size: usize) -> Oid {
    let mut data = Vec::with_capacity(size);
    let mut hash = Oid::ZERO_SHA1;
    while data.len() < size {
        hash = Oid::hash_object(ObjectType::Blob, hash.as_bytes()).unwrap();
        data.extend_from_slice(hash.as_bytes());
    }
    let blob = repository.blob(&data).unwrap();
    let mut tree = repository.treebuilder(None).unwrap();
    tree.insert("large.bin", blob, 0o100_644).unwrap();
    let tree = repository.find_tree(tree.write().unwrap()).unwrap();
    let author = git2::Signature::now("Ada", "ada@example.com").unwrap();
    repository
        .commit(
            Some("refs/heads/main"),
            &author,
            &author,
            "large",
            &tree,
            &[],
        )
        .unwrap()
}

/// Pushes a 4 MiB commit to `pushed` of the server.
fn push_large_commit(server: &Server) -> Result<Oid, git2::Error> {
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let pushed = commit_large_blob(&repository, 4 * 1024 * 1024);
    let mut options = PushOptions::new();
    options.remote_callbacks(credentials());
    repository
        .remote_anonymous(&format!("{}/remote.git", server.url))
        .unwrap()
        .push(&["refs/heads/main:refs/heads/pushed"], Some(&mut options))?;
    Ok(pushed)
}

#[test]
fn streams_a_large_push_after_a_probe() {
    let server = Server::start(Options::default());

    let pushed = push_large_commit(&server).unwrap();

    assert_eq!(
        server.remote().refname_to_id("refs/heads/pushed").unwrap(),
        pushed
    );
    let requests = server.requests.lock().unwrap();
    let lines: Vec<_> = requests.iter().map(|(line, _)| line.as_str()).collect();
    assert_eq!(
        lines,
        [
            "GET /remote.git/info/refs?service=git-receive-pack",
            "POST /remote.git/git-receive-pack",
            "POST /remote.git/git-receive-pack",
        ]
    );
    assert!(requests[1].1.contains(&"content-length: 4".to_owned()));
    assert!(
        requests[2]
            .1
            .contains(&"transfer-encoding: chunked".to_owned())
    );
}

#[test]
fn streams_a_large_push_with_the_credentials_of_the_callback() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });

    let pushed = push_large_commit(&server).unwrap();

    assert_eq!(
        server.remote().refname_to_id("refs/heads/pushed").unwrap(),
        pushed
    );
    let requests = server.requests.lock().unwrap();
    let streamed = &requests.last().unwrap().1;
    assert!(streamed.contains(&"transfer-encoding: chunked".to_owned()));
    assert!(streamed.contains(&format!("authorization: {AUTHORIZATION}")));
}

#[test]
fn streams_a_large_push_after_the_remote_asks_for_credentials() {
    let server = Server::start(Options {
        private_posts: true,
        ..Options::default()
    });

    let pushed = push_large_commit(&server).unwrap();

    assert_eq!(
        server.remote().refname_to_id("refs/heads/pushed").unwrap(),
        pushed
    );
    assert_eq!(
        server.request_lines(),
        [
            "GET /remote.git/info/refs?service=git-receive-pack",
            "POST /remote.git/git-receive-pack",
            "POST /remote.git/git-receive-pack",
            "POST /remote.git/git-receive-pack",
        ]
    );
    let requests = server.requests.lock().unwrap();
    let streamed = &requests.last().unwrap().1;
    assert!(streamed.contains(&"transfer-encoding: chunked".to_owned()));
    assert!(streamed.contains(&format!("authorization: {AUTHORIZATION}")));
}

#[test]
fn fails_when_the_remote_refuses_a_streamed_request() {
    let server = Server::start(Options {
        refuses_chunks: true,
        ..Options::default()
    });

    let error = push_large_commit(&server).unwrap_err();

    assert_eq!(error.message(), "unexpected http status code: 413");
    let requests = server.requests.lock().unwrap();
    assert!(
        requests
            .last()
            .unwrap()
            .1
            .contains(&"expect: 100-continue".to_owned())
    );
    assert!(server.remote().refname_to_id("refs/heads/pushed").is_err());
}

#[test]
fn follows_a_redirect_of_the_first_request() {
    let server = Server::start(Options {
        moved: true,
        ..Options::default()
    });

    let fetched = fetch(
        &format!("{}/old/remote.git", server.url),
        RemoteCallbacks::new(),
    )
    .unwrap();

    assert_eq!(fetched, server.head);
    assert_eq!(
        server.request_lines(),
        [
            "GET /old/remote.git/info/refs?service=git-upload-pack",
            "GET /remote.git/info/refs?service=git-upload-pack",
            "POST /remote.git/git-upload-pack",
        ]
    );
}

#[test]
fn asks_credentials_for_the_remote_after_a_redirect_to_another_server() {
    let private = Server::start(Options {
        private: true,
        ..Options::default()
    });
    let public = Server::start(Options {
        moved_to: Some(private.url.clone()),
        ..Options::default()
    });
    let asked = Arc::new(Mutex::new(Vec::new()));
    let urls = asked.clone();
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(move |url, _, _| {
        urls.lock().unwrap().push(url.to_owned());
        Cred::userpass_plaintext(USERNAME, PASSWORD)
    });

    let fetched = fetch(&format!("{}/remote.git", public.url), callbacks).unwrap();

    assert_eq!(fetched, private.head);
    assert_eq!(
        *asked.lock().unwrap(),
        [format!("{}/remote.git", private.url)]
    );
    assert_eq!(public.request_lines().len(), 1);
}

#[test]
fn keeps_the_credentials_from_the_server_of_a_redirect() {
    let other = Server::start(Options::default());
    let private = Server::start(Options {
        private: true,
        moved_to: Some(other.url.clone()),
        ..Options::default()
    });

    let fetched = fetch(&format!("{}/remote.git", private.url), credentials()).unwrap();

    assert_eq!(fetched, other.head);
    let requests = other.requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    for (_, headers) in requests.iter() {
        assert!(
            !headers
                .iter()
                .any(|header| header.starts_with("authorization"))
        );
    }
}

#[test]
fn refuses_a_redirect_to_another_server_when_the_fetch_follows_none() {
    let other = Server::start(Options::default());
    let server = Server::start(Options {
        moved_to: Some(other.url.clone()),
        ..Options::default()
    });
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let mut options = FetchOptions::new();
    options.follow_redirects(RemoteRedirect::None);

    let error = repository
        .remote_anonymous(&format!("{}/remote.git", server.url))
        .unwrap()
        .fetch(&["refs/heads/main"], Some(&mut options), None)
        .unwrap_err();

    assert_eq!(error.class(), ErrorClass::Http);
    assert!(other.request_lines().is_empty());
}

#[test]
fn fails_with_an_auth_error_when_the_remote_wants_a_token() {
    let server = Server::start(Options {
        private: true,
        bearer: true,
        ..Options::default()
    });

    let error = fetch(&format!("{}/remote.git", server.url), credentials()).unwrap_err();

    assert_eq!(error.code(), ErrorCode::Auth);
    assert_eq!(server.request_lines().len(), 1);
}

#[test]
fn sends_the_credentials_of_the_url_after_the_remote_asks() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });
    let url = server.url.replace("http://", "http://ada:secret@");

    let fetched = fetch(&format!("{url}/remote.git"), RemoteCallbacks::new()).unwrap();

    assert_eq!(fetched, server.head);
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests.len(), 3);
    assert!(
        !requests[0]
            .1
            .iter()
            .any(|header| header.starts_with("authorization"))
    );
    assert!(
        requests[1]
            .1
            .contains(&format!("authorization: {AUTHORIZATION}"))
    );
}

#[test]
fn gives_the_username_of_the_url_to_the_credentials_callback() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });
    let url = server.url.replace("http://", "http://a%40da@");
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_, username, _| {
        assert_eq!(username, Some("a@da"));
        Cred::userpass_plaintext(USERNAME, PASSWORD)
    });

    let fetched = fetch(&format!("{url}/remote.git"), callbacks).unwrap();

    assert_eq!(fetched, server.head);
}

#[test]
fn stops_when_the_remote_refuses_every_credential() {
    let server = Server::start(Options {
        private: true,
        ..Options::default()
    });
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(|_, _, _| Cred::userpass_plaintext(USERNAME, "wrong"));

    let error = fetch(&format!("{}/remote.git", server.url), callbacks).unwrap_err();

    assert_eq!(
        error.message(),
        "too many redirects or authentication replays"
    );
    assert_eq!(server.request_lines().len(), 15);
}

#[test]
fn reports_the_status_code_of_a_refused_request() {
    let server = Server::start(Options {
        forbidden: true,
        ..Options::default()
    });

    let error = fetch(&format!("{}/remote.git", server.url), credentials()).unwrap_err();

    assert_eq!(error.class(), ErrorClass::Http);
    assert_eq!(error.message(), "unexpected http status code: 403");
}

#[test]
fn keeps_the_password_of_the_url_out_of_the_error() {
    let other = Server::start(Options::default());
    let server = Server::start(Options {
        moved_to: Some(other.url.replace("http://", "http://grace:hidden@")),
        ..Options::default()
    });
    let url = server.url.replace("http://", "http://ada:secret@");
    let local = tempfile::tempdir().unwrap();
    let repository = Repository::init(local.path()).unwrap();
    let mut options = FetchOptions::new();
    options.follow_redirects(RemoteRedirect::None);

    let error = repository
        .remote_anonymous(&format!("{url}/remote.git"))
        .unwrap()
        .fetch(&["refs/heads/main"], Some(&mut options), None)
        .unwrap_err();

    assert_eq!(
        error.message(),
        format!(
            "{}/remote.git redirects to {}/remote.git/info/refs?service=git-upload-pack, which is another server",
            server.url, other.url
        )
    );
}

#[test]
fn fails_with_an_http_error_for_a_missing_remote() {
    let server = Server::start(Options::default());

    let error = fetch(
        &format!("{}/missing.git", server.url),
        RemoteCallbacks::new(),
    )
    .unwrap_err();

    assert_eq!(error.message(), "unexpected http status code: 404");
}

#[test]
fn fails_with_a_network_error_when_nothing_listens() {
    register();
    let address = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();

    let error = fetch(
        &format!("http://{address}/remote.git"),
        RemoteCallbacks::new(),
    )
    .unwrap_err();

    assert_eq!(error.class(), ErrorClass::Net);
}
