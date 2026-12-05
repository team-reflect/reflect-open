//! The smart HTTP protocol of Git over a [`ureq::Agent`].

use std::io::{self, Read};

use base64::Engine;
use percent_encoding::percent_decode_str;
use ureq::SendBody;
use ureq::http::{Request, Response, StatusCode, header};
use url::Url;

/// The most requests for one answer: the redirects and the credential
/// attempts together.
const MAX_REQUESTS: usize = 15;

const USER_AGENT: &str = concat!("git/2.0 (git2-rustls ", env!("CARGO_PKG_VERSION"), ")");

#[derive(Clone, Copy)]
pub(crate) enum Service {
    UploadPackLs,
    UploadPack,
    ReceivePackLs,
    ReceivePack,
}

impl Service {
    /// The first request of a fetch or a push: it lists the references.
    fn is_advertisement(self) -> bool {
        matches!(self, Self::UploadPackLs | Self::ReceivePackLs)
    }

    fn path(self) -> &'static str {
        match self {
            Self::UploadPackLs => "/info/refs?service=git-upload-pack",
            Self::UploadPack => "/git-upload-pack",
            Self::ReceivePackLs => "/info/refs?service=git-receive-pack",
            Self::ReceivePack => "/git-receive-pack",
        }
    }

    fn request_type(self) -> &'static str {
        match self {
            Self::UploadPackLs | Self::UploadPack => "application/x-git-upload-pack-request",
            Self::ReceivePackLs | Self::ReceivePack => "application/x-git-receive-pack-request",
        }
    }

    fn response_type(self) -> &'static str {
        match self {
            Self::UploadPackLs => "application/x-git-upload-pack-advertisement",
            Self::UploadPack => "application/x-git-upload-pack-result",
            Self::ReceivePackLs => "application/x-git-receive-pack-advertisement",
            Self::ReceivePack => "application/x-git-receive-pack-result",
        }
    }
}

/// A response body that another thread can read.
pub(crate) type Reader = Box<dyn Read + Send>;

pub(crate) enum Failure {
    /// The remote answered, but not as a Git remote does.
    Http(String),
    /// The remote wants credentials that it did not get.
    Auth(String),
    /// No answer arrived.
    Network(String),
    /// The remote has no certificate that the verifier accepts.
    Certificate(String),
    /// The TLS handshake failed for another reason.
    Tls(String),
    /// A libgit2 callback failed with this code, and libgit2 holds its error.
    Reported(i32),
}

impl From<ureq::Error> for Failure {
    fn from(error: ureq::Error) -> Self {
        // A failed handshake arrives as an I/O error around the rustls error.
        let tls = match &error {
            ureq::Error::Rustls(tls) => Some(tls),
            ureq::Error::Io(io) => io.get_ref().and_then(|inner| inner.downcast_ref()),
            _ => None,
        };
        match tls {
            Some(rustls::Error::InvalidCertificate(_)) => Self::Certificate(error.to_string()),
            Some(_) => Self::Tls(error.to_string()),
            None => Self::Network(error.to_string()),
        }
    }
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        ureq::Error::Io(error).into()
    }
}

/// What the owner of the remote asks of its requests.
pub(crate) struct Options {
    /// Follows a redirect to another origin.
    pub(crate) follows_offsite: bool,
    /// The extra headers of each request, as `name: value` lines.
    pub(crate) headers: Vec<String>,
}

/// Answers a username and a password for a URL. The second argument is the
/// username of the remote URL.
type AskCredentials<'a> = dyn FnMut(&str, Option<&str>) -> Result<(String, String), Failure> + 'a;

/// The remote of a connection, after the redirects of its first request.
struct Remote {
    /// Without a username and a password.
    url: Url,
    username: Option<String>,
    /// The username and password of the remote URL, until a request uses them.
    credentials: Option<(String, String)>,
}

impl Remote {
    fn parse(url: &str) -> Result<Self, Failure> {
        let mut url = Url::parse(url).map_err(|error| Failure::Http(error.to_string()))?;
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
            service.path()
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
    /// response body. `ask_credentials` gets the URL that refused the request
    /// and answers a username and a password for it.
    pub(crate) fn send(
        &mut self,
        url: &str,
        service: Service,
        body: &[u8],
        options: &Options,
        ask_credentials: &mut AskCredentials<'_>,
    ) -> Result<Reader, Failure> {
        if service.is_advertisement() {
            self.reset();
        }
        let mut remote = match self.remote.take() {
            Some(remote) => remote,
            None => Remote::parse(url)?,
        };
        let response = self.exchange(&mut remote, service, body, options, ask_credentials);
        self.remote = Some(remote);
        response
    }

    fn exchange(
        &mut self,
        remote: &mut Remote,
        service: Service,
        body: &[u8],
        options: &Options,
        ask_credentials: &mut AskCredentials<'_>,
    ) -> Result<Reader, Failure> {
        for _ in 0..MAX_REQUESTS {
            let target = remote.target(service);
            let response = self.request(&target, service, body, options)?;
            match response.status() {
                StatusCode::OK => return accept(service, response),
                StatusCode::UNAUTHORIZED => {
                    if !offers_basic(&response) {
                        return Err(Failure::Auth(
                            "server requires authentication that we do not support".to_owned(),
                        ));
                    }
                    let (username, password) = match remote.credentials.take() {
                        Some(credentials) => credentials,
                        None => ask_credentials(
                            remote.url.as_str().trim_end_matches('/'),
                            remote.username.as_deref(),
                        )?,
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
                    if service.is_advertisement() =>
                {
                    self.redirect(remote, &target, &response, options)?;
                }
                status => return Err(fail_with_status(status)),
            }
        }
        // libgit2's wording.
        Err(Failure::Http(
            "too many redirects or authentication replays".to_owned(),
        ))
    }

    /// Starts a request to `service` of the remote that the last `send`
    /// reached, with its credentials. The body comes later.
    pub(crate) fn stream(&self, service: Service, options: &Options) -> Result<Streamed, Failure> {
        let remote = self
            .remote
            .as_ref()
            .ok_or_else(|| Failure::Http("the remote is not connected".to_owned()))?;
        // The remote can refuse the request before the body goes out, as
        // with `post_rpc` in Git.
        let request = self
            .start_request(&remote.target(service), service, options)
            .header(header::EXPECT, "100-continue");
        Ok(Streamed {
            agent: self.agent.clone(),
            request,
            service,
        })
    }

    fn start_request(
        &self,
        target: &str,
        service: Service,
        options: &Options,
    ) -> ureq::http::request::Builder {
        let mut request = Request::builder()
            .uri(target)
            .header(header::USER_AGENT, USER_AGENT);
        for line in &options.headers {
            if let Some((name, value)) = line.split_once(':') {
                request = request.header(name.trim(), value.trim());
            }
        }
        if let Some(authorization) = &self.authorization {
            request = request.header(header::AUTHORIZATION, authorization);
        }
        if service.is_advertisement() {
            request.method("GET").header(header::ACCEPT, "*/*")
        } else {
            request
                .method("POST")
                .header(header::ACCEPT, service.response_type())
                .header(header::CONTENT_TYPE, service.request_type())
        }
    }

    fn request(
        &self,
        target: &str,
        service: Service,
        body: &[u8],
        options: &Options,
    ) -> Result<Response<ureq::Body>, Failure> {
        let request = self.start_request(target, service, options);
        if service.is_advertisement() {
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
        options: &Options,
    ) -> Result<(), Failure> {
        let from = &remote.url;
        let location = response
            .headers()
            .get(header::LOCATION)
            .and_then(|location| location.to_str().ok())
            .unwrap_or_default();
        let mut moved = Url::parse(target)
            .and_then(|target| target.join(location))
            .map_err(|error| Failure::Http(format!("{from} redirects to '{location}': {error}")))?;
        let moved = without_credentials(&mut moved);
        // Servers redirect with or without the query of the request.
        let Some(path) = moved.path().strip_suffix("/info/refs") else {
            return Err(Failure::Http(format!(
                "{from} redirects to {moved}, which is not a Git remote"
            )));
        };
        if !matches!(moved.scheme(), "http" | "https")
            || (from.scheme() == "https" && moved.scheme() != "https")
        {
            return Err(Failure::Http(format!(
                "{from} redirects to {moved}, which is less secure"
            )));
        }
        if moved.origin() != from.origin() {
            if !options.follows_offsite {
                return Err(Failure::Http(format!(
                    "{from} redirects to {moved}, which is another server"
                )));
            }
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
    pub(crate) fn send(self, body: impl Read + 'static) -> Result<Reader, Failure> {
        let response = run(
            &self.agent,
            self.request.body(SendBody::from_owned_reader(body)),
        )?;
        match response.status() {
            StatusCode::OK => accept(self.service, response),
            StatusCode::UNAUTHORIZED => Err(Failure::Auth(
                "the remote refused the credentials during the request".to_owned(),
            )),
            status => Err(fail_with_status(status)),
        }
    }
}

fn run(
    agent: &ureq::Agent,
    request: ureq::http::Result<Request<impl ureq::AsSendBody>>,
) -> Result<Response<ureq::Body>, Failure> {
    let request = agent
        .configure_request(request.map_err(|error| Failure::Http(error.to_string()))?)
        .http_status_as_error(false)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .build();
    Ok(agent.run(request)?)
}

/// The body of a `200` response, when its content type is the one of `service`.
fn accept(service: Service, response: Response<ureq::Body>) -> Result<Reader, Failure> {
    let actual = response.headers().get(header::CONTENT_TYPE);
    if actual.is_none_or(|actual| actual != service.response_type()) {
        let actual = actual.map(|actual| String::from_utf8_lossy(actual.as_bytes()));
        return Err(Failure::Http(format!(
            "invalid content-type: '{}'",
            actual.unwrap_or_default()
        )));
    }
    Ok(Box::new(response.into_body().into_reader()))
}

fn fail_with_status(status: StatusCode) -> Failure {
    // libgit2's wording.
    Failure::Http(format!("unexpected http status code: {}", status.as_u16()))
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
