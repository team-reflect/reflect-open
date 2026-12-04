//! The smart HTTP protocol of Git over a [`ureq::Agent`].

use std::ffi::c_int;
use std::fmt::Display;
use std::io::Read;

use base64::Engine;
use libgit2_sys as raw;
use ureq::http::{Request, Response, StatusCode, header};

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
    pub(crate) fn from_raw(service: raw::git_smart_service_t) -> Result<Self, Failure> {
        match service {
            raw::GIT_SERVICE_UPLOADPACK_LS => Ok(Self::UploadPackLs),
            raw::GIT_SERVICE_UPLOADPACK => Ok(Self::UploadPack),
            raw::GIT_SERVICE_RECEIVEPACK_LS => Ok(Self::ReceivePackLs),
            raw::GIT_SERVICE_RECEIVEPACK => Ok(Self::ReceivePack),
            other => Err(Failure::http(format!("unknown smart service {other}"))),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::UploadPackLs | Self::UploadPack => "upload-pack",
            Self::ReceivePackLs | Self::ReceivePack => "receive-pack",
        }
    }

    /// The first request of a fetch or a push: it lists the references.
    fn is_advertisement(self) -> bool {
        matches!(self, Self::UploadPackLs | Self::ReceivePackLs)
    }

    fn path(self) -> String {
        if self.is_advertisement() {
            format!("/info/refs?service=git-{}", self.name())
        } else {
            format!("/git-{}", self.name())
        }
    }

    fn response_type(self) -> String {
        let kind = if self.is_advertisement() {
            "advertisement"
        } else {
            "result"
        };
        format!("application/x-git-{}-{kind}", self.name())
    }
}

/// An error for libgit2.
pub(crate) enum Failure {
    /// libgit2 already holds the error of this code.
    Reported(c_int),
    New {
        code: c_int,
        class: raw::git_error_t,
        message: String,
    },
}

impl Failure {
    pub(crate) fn http(message: impl Into<String>) -> Self {
        Self::New {
            code: raw::GIT_ERROR,
            class: raw::GIT_ERROR_HTTP,
            message: message.into(),
        }
    }

    pub(crate) fn auth(message: impl Into<String>) -> Self {
        Self::New {
            code: raw::GIT_EAUTH,
            class: raw::GIT_ERROR_HTTP,
            message: message.into(),
        }
    }

    pub(crate) fn network(error: impl Display) -> Self {
        Self::New {
            code: raw::GIT_ERROR,
            class: raw::GIT_ERROR_NET,
            message: error.to_string(),
        }
    }
}

impl From<ureq::Error> for Failure {
    fn from(error: ureq::Error) -> Self {
        // A failed handshake arrives as an I/O error around the rustls error.
        let tls = match &error {
            ureq::Error::Rustls(tls) => Some(tls),
            ureq::Error::Io(io) => io.get_ref().and_then(|inner| inner.downcast_ref()),
            _ => None,
        };
        let code = match tls {
            Some(rustls::Error::InvalidCertificate(_)) => raw::GIT_ECERTIFICATE,
            Some(_) => raw::GIT_ERROR,
            None => return Self::network(error),
        };
        Self::New {
            code,
            class: raw::GIT_ERROR_SSL,
            message: error.to_string(),
        }
    }
}

/// What the owner of the remote asks of its requests.
pub(crate) struct Options {
    /// Follows a redirect to another origin.
    pub(crate) follows_offsite: bool,
    /// The extra headers of each request, as `name: value` lines.
    pub(crate) headers: Vec<String>,
}

/// Answers a username and a password for a URL.
type AskCredentials<'a> = dyn FnMut(&str) -> Result<(String, String), Failure> + 'a;

/// The requests of one remote connection.
pub(crate) struct Session {
    agent: ureq::Agent,
    /// The remote URL after the redirects of the first request.
    base: Option<String>,
    authorization: Option<String>,
}

impl Session {
    pub(crate) fn new(agent: ureq::Agent) -> Self {
        Self {
            agent,
            base: None,
            authorization: None,
        }
    }

    /// Forgets the remote, so the next connection starts from its own URL.
    pub(crate) fn close(&mut self) {
        self.base = None;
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
    ) -> Result<Box<dyn Read + Send>, Failure> {
        if service.is_advertisement() {
            self.close();
        }
        for _ in 0..MAX_REQUESTS {
            let base = self
                .base
                .get_or_insert_with(|| url.trim_end_matches('/').to_owned())
                .clone();
            let target = format!("{base}{}", service.path());
            let response = self.request(&target, service, body, options)?;
            match response.status() {
                StatusCode::OK => {
                    let expected = service.response_type();
                    let actual = response.headers().get(header::CONTENT_TYPE);
                    if actual.is_none_or(|actual| actual != expected.as_str()) {
                        let actual =
                            actual.map(|actual| String::from_utf8_lossy(actual.as_bytes()));
                        return Err(Failure::http(format!(
                            "invalid content-type: '{}'",
                            actual.unwrap_or_default()
                        )));
                    }
                    return Ok(Box::new(response.into_body().into_reader()));
                }
                StatusCode::UNAUTHORIZED => {
                    if !offers_basic(&response) {
                        return Err(Failure::auth(
                            "server requires authentication that we do not support",
                        ));
                    }
                    let (username, password) = ask_credentials(&base)?;
                    let token = base64::engine::general_purpose::STANDARD
                        .encode(format!("{username}:{password}"));
                    self.authorization = Some(format!("Basic {token}"));
                }
                // Like libgit2, follow redirects only on the first request.
                StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::SEE_OTHER
                | StatusCode::TEMPORARY_REDIRECT
                | StatusCode::PERMANENT_REDIRECT
                    if service.is_advertisement() =>
                {
                    self.redirect(&response, options)?;
                }
                // The wording of libgit2, which callers match on.
                status => {
                    return Err(Failure::http(format!(
                        "unexpected http status code: {}",
                        status.as_u16()
                    )));
                }
            }
        }
        Err(Failure::auth(
            "too many redirects or authentication replays",
        ))
    }

    fn request(
        &self,
        target: &str,
        service: Service,
        body: &[u8],
        options: &Options,
    ) -> Result<Response<ureq::Body>, Failure> {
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
            self.run(request.method("GET").header(header::ACCEPT, "*/*").body(()))
        } else {
            let request = request
                .method("POST")
                .header(header::ACCEPT, service.response_type())
                .header(
                    header::CONTENT_TYPE,
                    format!("application/x-git-{}-request", service.name()),
                );
            self.run(request.body(body))
        }
    }

    fn run(
        &self,
        request: ureq::http::Result<Request<impl ureq::AsSendBody>>,
    ) -> Result<Response<ureq::Body>, Failure> {
        let request = self
            .agent
            .configure_request(request.map_err(|error| Failure::http(error.to_string()))?)
            .http_status_as_error(false)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .build();
        Ok(self.agent.run(request)?)
    }

    /// Moves the base URL to the `Location` of `response`.
    fn redirect(
        &mut self,
        response: &Response<ureq::Body>,
        options: &Options,
    ) -> Result<(), Failure> {
        let base = self.base.as_deref().unwrap_or_default();
        let location = response
            .headers()
            .get(header::LOCATION)
            .and_then(|location| location.to_str().ok())
            .unwrap_or_default();
        let target = if location.starts_with('/') && !location.starts_with("//") {
            format!("{}{location}", origin(base))
        } else {
            location.to_owned()
        };
        // Servers redirect with or without the query of the request.
        let path = target.split_once('?').map_or(&*target, |(path, _)| path);
        let moved = path
            .strip_suffix("/info/refs")
            .filter(|moved| moved.contains("://"))
            .ok_or_else(|| {
                Failure::http(format!(
                    "{} redirects to '{}', which is not a Git remote",
                    redact(base),
                    redact(&target)
                ))
            })?;
        if is_https(base) && !is_https(moved) {
            return Err(Failure::http(format!(
                "{} redirects to {}, which is not HTTPS",
                redact(base),
                redact(&target)
            )));
        }
        if !origin(moved).eq_ignore_ascii_case(&origin(base)) {
            if !options.follows_offsite {
                return Err(Failure::http(format!(
                    "{} redirects to {}, which is another server",
                    redact(base),
                    redact(&target)
                )));
            }
            self.authorization = None;
        }
        self.base = Some(moved.to_owned());
        Ok(())
    }
}

/// A `401` response that accepts a username and a password.
fn offers_basic(response: &Response<ureq::Body>) -> bool {
    response
        .headers()
        .get_all(header::WWW_AUTHENTICATE)
        .iter()
        .filter_map(|challenge| challenge.to_str().ok())
        .any(|challenge| {
            challenge
                .get(..5)
                .is_some_and(|scheme| scheme.eq_ignore_ascii_case("basic"))
        })
}

fn is_https(url: &str) -> bool {
    url.get(..8)
        .is_some_and(|scheme| scheme.eq_ignore_ascii_case("https://"))
}

/// The scheme, host and port of `url`.
fn origin(url: &str) -> String {
    let (prefix, _) = split_path(url);
    redact(prefix)
}

/// `url` without its username and password.
pub(crate) fn redact(url: &str) -> String {
    let (prefix, path) = split_path(url);
    let scheme = prefix.find("://").map_or(0, |scheme| scheme + 3);
    let host = prefix.rfind('@').map_or(scheme, |user| user + 1);
    format!("{}{}{path}", &prefix[..scheme], &prefix[host..])
}

/// Splits `url` before its path.
fn split_path(url: &str) -> (&str, &str) {
    let authority = url.find("://").map_or(0, |scheme| scheme + 3);
    let end = url[authority..]
        .find(['/', '?', '#'])
        .map_or(url.len(), |path| authority + path);
    url.split_at(end)
}
