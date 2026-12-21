//! The smart HTTP protocol of Git over a [`ureq::Agent`].

use std::io::{self, Read};

use base64::Engine;
use git2::transport::{Service, TransportContext};
use git2::{CredentialType, Error, ErrorClass, ErrorCode};
use percent_encoding::percent_decode_str;
use ureq::SendBody;
use ureq::http::{Request, Response, StatusCode, header};
use url::Url;

/// The most requests for one answer: the redirects and the credential
/// attempts together.
const MAX_REQUESTS: usize = 15;

const USER_AGENT: &str = concat!("git/2.0 (git2-rustls ", env!("CARGO_PKG_VERSION"), ")");

/// The first request of a fetch or a push: it lists the references.
fn is_advertisement(service: Service) -> bool {
    matches!(service, Service::UploadPackLs | Service::ReceivePackLs)
}

fn service_path(service: Service) -> &'static str {
    match service {
        Service::UploadPackLs => "/info/refs?service=git-upload-pack",
        Service::UploadPack => "/git-upload-pack",
        Service::ReceivePackLs => "/info/refs?service=git-receive-pack",
        Service::ReceivePack => "/git-receive-pack",
    }
}

fn request_type(service: Service) -> &'static str {
    match service {
        Service::UploadPackLs | Service::UploadPack => "application/x-git-upload-pack-request",
        Service::ReceivePackLs | Service::ReceivePack => "application/x-git-receive-pack-request",
    }
}

fn response_type(service: Service) -> &'static str {
    match service {
        Service::UploadPackLs => "application/x-git-upload-pack-advertisement",
        Service::UploadPack => "application/x-git-upload-pack-result",
        Service::ReceivePackLs => "application/x-git-receive-pack-advertisement",
        Service::ReceivePack => "application/x-git-receive-pack-result",
    }
}

/// A response body that another thread can read.
pub(crate) type Reader = Box<dyn Read + Send>;

/// The remote answered, but not as a Git remote does.
pub(crate) fn http_error(message: impl AsRef<str>) -> Error {
    Error::new(ErrorCode::GenericError, ErrorClass::Http, message)
}

/// The remote wants credentials that it did not get.
fn auth_error(message: impl AsRef<str>) -> Error {
    Error::new(ErrorCode::Auth, ErrorClass::Http, message)
}

/// No answer arrived.
pub(crate) fn network_error(message: impl AsRef<str>) -> Error {
    Error::new(ErrorCode::GenericError, ErrorClass::Net, message)
}

pub(crate) fn io_error(error: io::Error) -> Error {
    request_error(&ureq::Error::Io(error))
}

fn request_error(error: &ureq::Error) -> Error {
    // A failed handshake arrives as an I/O error around the rustls error.
    let tls = match error {
        ureq::Error::Rustls(tls) => Some(tls),
        ureq::Error::Io(io) => io.get_ref().and_then(|inner| inner.downcast_ref()),
        _ => None,
    };
    let (code, class) = match tls {
        Some(rustls::Error::InvalidCertificate(_)) => (ErrorCode::Certificate, ErrorClass::Ssl),
        Some(_) => (ErrorCode::GenericError, ErrorClass::Ssl),
        None => (ErrorCode::GenericError, ErrorClass::Net),
    };
    Error::new(code, class, error.to_string())
}

/// The remote of a connection, after the redirects of its first request.
struct Remote {
    /// Without a username and a password.
    url: Url,
    username: Option<String>,
    /// The username and password of the remote URL, until a request uses them.
    credentials: Option<(String, String)>,
}

impl Remote {
    fn parse(url: &str) -> Result<Self, Error> {
        let mut url = Url::parse(url).map_err(|error| http_error(error.to_string()))?;
        let decode = |part: &str| percent_decode_str(part).decode_utf8_lossy().into_owned();
        let username = Some(decode(url.username())).filter(|username| !username.is_empty());
        let credentials = username.clone().zip(url.password().map(decode));
        Ok(Self {
            url: without_credentials(&mut url),
            username,
            credentials,
        })
    }

    fn target(&self, service: Service) -> String {
        format!(
            "{}{}",
            self.url.as_str().trim_end_matches('/'),
            service_path(service)
        )
    }
}

/// The requests of one remote connection.
pub(crate) struct Session {
    agent: ureq::Agent,
    remote: Option<Remote>,
    authorization: Option<String>,
}

impl Session {
    pub(crate) fn new(agent: ureq::Agent) -> Self {
        Self {
            agent,
            remote: None,
            authorization: None,
        }
    }

    /// Forgets the remote, so the next connection starts from its own URL.
    pub(crate) fn reset(&mut self) {
        self.remote = None;
        self.authorization = None;
    }

    /// Sends `body` to `service` of the remote at `url` and returns the
    /// response body. A `401` asks `context` for the credentials.
    pub(crate) fn send(
        &mut self,
        url: &str,
        service: Service,
        body: &[u8],
        context: &mut TransportContext<'_>,
    ) -> Result<Reader, Error> {
        if is_advertisement(service) {
            self.reset();
        }
        let mut remote = match self.remote.take() {
            Some(remote) => remote,
            None => Remote::parse(url)?,
        };
        let response = self.exchange(&mut remote, service, body, context);
        self.remote = Some(remote);
        response
    }

    fn exchange(
        &mut self,
        remote: &mut Remote,
        service: Service,
        body: &[u8],
        context: &mut TransportContext<'_>,
    ) -> Result<Reader, Error> {
        for _ in 0..MAX_REQUESTS {
            let target = remote.target(service);
            let response = self.request(&target, service, body)?;
            match response.status() {
                StatusCode::OK => return accept(service, response),
                StatusCode::UNAUTHORIZED => {
                    if !offers_basic(&response) {
                        return Err(auth_error(
                            "server requires authentication that we do not support",
                        ));
                    }
                    let (username, password) = match remote.credentials.take() {
                        Some(credentials) => credentials,
                        None => ask_credentials(remote, context)?,
                    };
                    let token = base64::engine::general_purpose::STANDARD
                        .encode(format!("{username}:{password}"));
                    self.authorization = Some(format!("Basic {token}"));
                }
                StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::SEE_OTHER
                | StatusCode::TEMPORARY_REDIRECT
                | StatusCode::PERMANENT_REDIRECT
                    if is_advertisement(service) =>
                {
                    self.redirect(remote, &target, &response)?;
                }
                status => return Err(fail_with_status(status)),
            }
        }
        // libgit2's wording.
        Err(http_error("too many redirects or authentication replays"))
    }

    /// Starts a request to `service` of the remote that the last `send`
    /// reached, with its credentials. The body comes later.
    pub(crate) fn stream(&self, service: Service) -> Result<Streamed, Error> {
        let remote = self
            .remote
            .as_ref()
            .ok_or_else(|| http_error("the remote is not connected"))?;
        // The remote can refuse the request before the body goes out, as
        // with `post_rpc` in Git.
        let request = self
            .start_request(&remote.target(service), service)
            .header(header::EXPECT, "100-continue");
        Ok(Streamed {
            agent: self.agent.clone(),
            request,
            service,
        })
    }

    fn start_request(&self, target: &str, service: Service) -> ureq::http::request::Builder {
        let mut request = Request::builder()
            .uri(target)
            .header(header::USER_AGENT, USER_AGENT);
        if let Some(authorization) = &self.authorization {
            request = request.header(header::AUTHORIZATION, authorization);
        }
        if is_advertisement(service) {
            request.method("GET").header(header::ACCEPT, "*/*")
        } else {
            request
                .method("POST")
                .header(header::ACCEPT, response_type(service))
                .header(header::CONTENT_TYPE, request_type(service))
        }
    }

    fn request(
        &self,
        target: &str,
        service: Service,
        body: &[u8],
    ) -> Result<Response<ureq::Body>, Error> {
        let request = self.start_request(target, service);
        if is_advertisement(service) {
            run(&self.agent, request.body(()))
        } else {
            run(&self.agent, request.body(body))
        }
    }

    /// Moves `remote` to the `Location` of the `response` to the request of
    /// `target`.
    fn redirect(
        &mut self,
        remote: &mut Remote,
        target: &str,
        response: &Response<ureq::Body>,
    ) -> Result<(), Error> {
        let from = &remote.url;
        let location = response
            .headers()
            .get(header::LOCATION)
            .and_then(|location| location.to_str().ok())
            .unwrap_or_default();
        let mut moved = Url::parse(target)
            .and_then(|target| target.join(location))
            .map_err(|error| http_error(format!("{from} redirects to '{location}': {error}")))?;
        let moved = without_credentials(&mut moved);
        // Servers redirect with or without the query of the request.
        let Some(path) = moved.path().strip_suffix("/info/refs") else {
            return Err(http_error(format!(
                "{from} redirects to {moved}, which is not a Git remote"
            )));
        };
        if !matches!(moved.scheme(), "http" | "https")
            || (from.scheme() == "https" && moved.scheme() != "https")
        {
            return Err(http_error(format!(
                "{from} redirects to {moved}, which is less secure"
            )));
        }
        if moved.origin() != from.origin() {
            self.authorization = None;
            remote.credentials = None;
            remote.username = None;
        }
        let mut url = moved.clone();
        url.set_path(path);
        url.set_query(None);
        remote.url = url;
        Ok(())
    }
}

/// A request whose body arrives later, from a reader. It holds no borrow of the
/// session, so another thread can send it.
pub(crate) struct Streamed {
    agent: ureq::Agent,
    request: ureq::http::request::Builder,
    service: Service,
}

impl Streamed {
    /// Sends the request with `body` as its chunked body and returns the
    /// response body. It neither follows redirects nor replays credentials.
    pub(crate) fn send(self, body: impl Read + 'static) -> Result<Reader, Error> {
        let response = run(
            &self.agent,
            self.request.body(SendBody::from_owned_reader(body)),
        )?;
        match response.status() {
            StatusCode::OK => accept(self.service, response),
            StatusCode::UNAUTHORIZED => Err(auth_error(
                "the remote refused the credentials during the request",
            )),
            status => Err(fail_with_status(status)),
        }
    }
}

fn run(
    agent: &ureq::Agent,
    request: ureq::http::Result<Request<impl ureq::AsSendBody>>,
) -> Result<Response<ureq::Body>, Error> {
    let request = agent
        .configure_request(request.map_err(|error| http_error(error.to_string()))?)
        .http_status_as_error(false)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .build();
    agent.run(request).map_err(|error| request_error(&error))
}

/// The body of a `200` response, when its content type is the one of `service`.
fn accept(service: Service, response: Response<ureq::Body>) -> Result<Reader, Error> {
    let actual = response.headers().get(header::CONTENT_TYPE);
    if actual.is_none_or(|actual| actual != response_type(service)) {
        let actual = actual.map(|actual| String::from_utf8_lossy(actual.as_bytes()));
        return Err(http_error(format!(
            "invalid content-type: '{}'",
            actual.unwrap_or_default()
        )));
    }
    Ok(Box::new(response.into_body().into_reader()))
}

fn fail_with_status(status: StatusCode) -> Error {
    // libgit2's wording.
    http_error(format!("unexpected http status code: {}", status.as_u16()))
}

/// Asks the `credentials` callback of git2 for a username and a password.
fn ask_credentials(
    remote: &Remote,
    context: &mut TransportContext<'_>,
) -> Result<(String, String), Error> {
    let credential = context
        .credentials(
            remote.url.as_str().trim_end_matches('/'),
            remote.username.as_deref(),
            CredentialType::USER_PASS_PLAINTEXT,
        )?
        .ok_or_else(|| auth_error("authentication required but no callback set"))?;
    let (username, password) = credential
        .userpass()
        .ok_or_else(|| auth_error("the credential is not a username and a password"))?;
    let decode = |part| String::from_utf8_lossy(part).into_owned();
    Ok((decode(username), decode(password)))
}

/// Takes the username, the password and the fragment out of `url`.
fn without_credentials(url: &mut Url) -> Url {
    // A URL that cannot hold a username holds none.
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_fragment(None);
    url.clone()
}

/// A `401` response that accepts a username and a password.
fn offers_basic(response: &Response<ureq::Body>) -> bool {
    response
        .headers()
        .get_all(header::WWW_AUTHENTICATE)
        .iter()
        .filter_map(|challenge| challenge.to_str().ok())
        .filter_map(|challenge| challenge.split_ascii_whitespace().next())
        .any(|scheme| scheme.eq_ignore_ascii_case("basic"))
}
