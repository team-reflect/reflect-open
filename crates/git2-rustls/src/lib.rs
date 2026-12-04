//! An HTTP transport for libgit2 on [`ureq`] and rustls.
//!
//! libgit2 sends `http://` and `https://` remotes through the registered
//! [`ureq::Agent`], so the agent decides the TLS configuration, the proxy and
//! the timeouts. A remote that answers `401` gets the username and password of
//! the `credentials` callback of git2.

mod session;
mod transport;

pub use transport::register;
