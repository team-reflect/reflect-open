//! A one-shot OAuth loopback redirect listener (RFC 8252 section 7.3).
//!
//! The listener binds a random port on `127.0.0.1` and answers `GET <path>`
//! requests whose `Host` is `127.0.0.1:<port>`. It hands the raw query string
//! of each valid request to [`Listener::next_callback`] and answers every other
//! request with `400`. It knows nothing about any OAuth provider.

use std::fmt;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use reflect_types::AppError;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, mpsc};
use tokio::task::{JoinHandle, JoinSet};

/// The largest request head the listener reads.
const MAX_HEAD_BYTES: usize = 8 * 1024;

/// How long one connection may take to send its request head.
const READ_TIMEOUT: Duration = Duration::from_secs(5);

const SUCCESS_PAGE: &str = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Reflect</title></head>\
<body><p>You can return to Reflect. You may close this tab.</p></body></html>";

/// Why [`Listener::next_callback`] returned no query.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    /// No valid callback arrived within the timeout.
    Timeout,
    /// The listener was closed.
    Closed,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Timeout => f.write_str("timed out waiting for the OAuth callback"),
            Self::Closed => f.write_str("the OAuth callback listener is closed"),
        }
    }
}

impl std::error::Error for Error {}

impl From<Error> for AppError {
    fn from(err: Error) -> Self {
        match err {
            Error::Timeout => AppError::Network {
                message: err.to_string(),
            },
            Error::Closed => AppError::io(err.to_string()),
        }
    }
}

/// What a connection checks a request against and how it answers.
struct Route {
    path: String,
    host: String,
    redirect: Option<String>,
}

/// A loopback listener that queues the query strings of valid callbacks.
pub struct Listener {
    port: u16,
    callbacks: Mutex<mpsc::UnboundedReceiver<String>>,
    task: JoinHandle<()>,
}

impl Listener {
    /// Binds `127.0.0.1:0` and starts answering requests for `path`. A valid
    /// callback gets a `302` to `redirect` when it is set, else a static page.
    /// Must run inside a Tokio runtime.
    pub async fn bind(path: String, redirect: Option<String>) -> io::Result<Self> {
        if !path.starts_with('/') || path.contains(['?', '#']) || has_control(&path) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid callback path",
            ));
        }
        if redirect.as_deref().is_some_and(has_control) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid redirect URL",
            ));
        }
        let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))).await?;
        let port = listener.local_addr()?.port();
        let route = Arc::new(Route {
            path,
            host: format!("127.0.0.1:{port}"),
            redirect,
        });
        let (sender, receiver) = mpsc::unbounded_channel();
        let task = tokio::spawn(accept_loop(listener, route, sender));
        Ok(Self {
            port,
            callbacks: Mutex::new(receiver),
            task,
        })
    }

    /// The bound port.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Waits up to `timeout` for the next valid callback and returns its raw
    /// query string (empty when the request has none).
    pub async fn next_callback(&self, timeout: Duration) -> Result<String, Error> {
        let mut callbacks = self.callbacks.lock().await;
        match tokio::time::timeout(timeout, callbacks.recv()).await {
            Err(_) => Err(Error::Timeout),
            Ok(None) => Err(Error::Closed),
            Ok(Some(query)) => Ok(query),
        }
    }

    /// Stops listening and wakes any waiter with [`Error::Closed`].
    pub fn close(&self) {
        self.task.abort();
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.close();
    }
}

fn has_control(value: &str) -> bool {
    value.chars().any(char::is_control)
}

async fn accept_loop(
    listener: TcpListener,
    route: Arc<Route>,
    sender: mpsc::UnboundedSender<String>,
) {
    let mut connections = JoinSet::new();
    loop {
        while connections.try_join_next().is_some() {}
        if let Ok((stream, _)) = listener.accept().await {
            connections.spawn(serve(stream, Arc::clone(&route), sender.clone()));
        }
    }
}

/// Answers one connection and queues its query when the request is valid.
async fn serve(mut stream: TcpStream, route: Arc<Route>, sender: mpsc::UnboundedSender<String>) {
    let query = match tokio::time::timeout(READ_TIMEOUT, read_head(&mut stream)).await {
        Ok(Some(head)) => match_callback(&head, &route),
        _ => None,
    };
    let response = match (&query, &route.redirect) {
        (None, _) => response("400 Bad Request", &[], ""),
        (Some(_), Some(location)) => response("302 Found", &[("Location", location)], ""),
        (Some(_), None) => response(
            "200 OK",
            &[
                ("Content-Type", "text/html; charset=utf-8"),
                ("Content-Security-Policy", "default-src 'none'"),
            ],
            SUCCESS_PAGE,
        ),
    };
    let written = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
    if let (Ok(()), Some(query)) = (written, query) {
        let _ = sender.send(query);
    }
}

/// Reads up to the end of the request head, or `None` when it is too large or
/// the connection ends first.
async fn read_head(stream: &mut TcpStream) -> Option<String> {
    let mut head = Vec::new();
    let mut chunk = [0; 1024];
    while !head.windows(4).any(|window| window == b"\r\n\r\n") {
        let read = stream.read(&mut chunk).await.ok()?;
        if read == 0 || head.len() + read > MAX_HEAD_BYTES {
            return None;
        }
        head.extend_from_slice(&chunk[..read]);
    }
    String::from_utf8(head).ok()
}

/// The query string of a valid callback request head.
fn match_callback(head: &str, route: &Route) -> Option<String> {
    let mut lines = head.split("\r\n");
    let mut request = lines.next()?.split(' ');
    let (method, target) = (request.next()?, request.next()?);
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let host_matches = lines.any(|line| {
        line.split_once(':').is_some_and(|(name, value)| {
            name.eq_ignore_ascii_case("host") && value.trim() == route.host
        })
    });
    (method == "GET" && path == route.path && host_matches).then(|| query.to_string())
}

fn response(status: &str, headers: &[(&str, &str)], body: &str) -> String {
    let mut out = format!("HTTP/1.1 {status}\r\n");
    for (name, value) in headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str(&format!(
        "Cache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    ));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn send(port: u16, request: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut reply = String::new();
        stream.read_to_string(&mut reply).await.unwrap();
        reply
    }

    fn get(port: u16, target: &str) -> String {
        format!("GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")
    }

    async fn assert_waiting(listener: &Listener) {
        assert_eq!(
            listener.next_callback(Duration::from_millis(50)).await,
            Err(Error::Timeout)
        );
    }

    #[tokio::test]
    async fn rejects_other_methods_hosts_and_paths() {
        let listener = Listener::bind("/auth/callback".into(), None).await.unwrap();
        let port = listener.port();
        let requests = [
            format!("POST /auth/callback?code=a HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"),
            format!("GET /auth/callback?code=a HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n"),
            "GET /auth/callback?code=a HTTP/1.1\r\n\r\n".to_string(),
            get(port, "/auth/other?code=a"),
            get(port, "/auth/callback/extra?code=a"),
        ];
        for request in requests {
            assert!(send(port, &request).await.starts_with("HTTP/1.1 400 "));
        }
        assert_waiting(&listener).await;
        send(port, &get(port, "/auth/callback?code=b")).await;
        assert_eq!(
            listener.next_callback(Duration::from_secs(5)).await,
            Ok("code=b".to_string())
        );
    }

    #[tokio::test]
    async fn serves_the_static_page_without_a_redirect() {
        let listener = Listener::bind("/cb".into(), None).await.unwrap();
        let port = listener.port();
        let reply = send(port, &get(port, "/cb?code=x&state=y")).await;
        assert!(reply.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(reply.contains("\r\nContent-Security-Policy: default-src 'none'\r\n"));
        assert!(reply.contains("\r\nCache-Control: no-store\r\n"));
        assert!(reply.ends_with(SUCCESS_PAGE));
        assert_eq!(
            listener.next_callback(Duration::from_secs(5)).await,
            Ok("code=x&state=y".to_string())
        );
    }

    #[tokio::test]
    async fn redirects_when_a_redirect_is_set() {
        let listener = Listener::bind("/cb".into(), Some("https://example.com/done".into()))
            .await
            .unwrap();
        let port = listener.port();
        let reply = send(port, &get(port, "/cb?code=x")).await;
        assert!(reply.starts_with("HTTP/1.1 302 Found\r\n"));
        assert!(reply.contains("\r\nLocation: https://example.com/done\r\n"));
        assert_eq!(
            listener.next_callback(Duration::from_secs(5)).await,
            Ok("code=x".to_string())
        );
    }

    #[tokio::test]
    async fn queues_callbacks_in_order() {
        let listener = Listener::bind("/cb".into(), None).await.unwrap();
        let port = listener.port();
        send(port, &get(port, "/cb?n=1")).await;
        send(port, &get(port, "/cb")).await;
        assert_eq!(
            listener.next_callback(Duration::from_secs(5)).await,
            Ok("n=1".to_string())
        );
        assert_eq!(
            listener.next_callback(Duration::from_secs(5)).await,
            Ok(String::new())
        );
        assert_waiting(&listener).await;
    }

    #[tokio::test]
    async fn closes_the_port_on_drop() {
        let listener = Listener::bind("/cb".into(), None).await.unwrap();
        let port = listener.port();
        drop(listener);
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while TcpStream::connect(("127.0.0.1", port)).await.is_ok() {
            assert!(tokio::time::Instant::now() < deadline, "port still open");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    #[tokio::test]
    async fn close_wakes_the_waiter() {
        let listener = Arc::new(Listener::bind("/cb".into(), None).await.unwrap());
        let waiter = tokio::spawn({
            let listener = Arc::clone(&listener);
            async move { listener.next_callback(Duration::from_secs(5)).await }
        });
        tokio::task::yield_now().await;
        listener.close();
        assert_eq!(waiter.await.unwrap(), Err(Error::Closed));
    }

    #[tokio::test]
    async fn rejects_a_redirect_with_control_characters() {
        let bound = Listener::bind("/cb".into(), Some("https://a\r\nSet-Cookie: x".into())).await;
        assert_eq!(bound.err().unwrap().kind(), io::ErrorKind::InvalidInput);
    }
}
