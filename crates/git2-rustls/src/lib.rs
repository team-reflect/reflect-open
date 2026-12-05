//! An HTTP transport for libgit2 on [`ureq`] and rustls.
//!
//! libgit2 sends `http://` and `https://` remotes through the registered
//! [`ureq::Agent`], so the agent decides the TLS configuration, the proxy and
//! the timeouts. A remote that answers `401` gets the username and password of
//! the `credentials` callback of git2.
//!
//! Of the options of a git2 remote, the transport reads `follow_redirects` and
//! `custom_headers`. It follows redirects only on the first request of a fetch
//! or a push. The `certificate_check` callback and the proxy options
//! have no effect. A push holds its whole pack in memory.

mod session;
mod transport;

pub use transport::{RegisterError, register};
