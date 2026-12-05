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
//! have no effect. A request body over 1 MiB goes out in chunks after a probe
//! request, as with `http.postBuffer` in Git, so a push never holds its whole
//! pack in memory. The per-read and per-write timeouts of the agent bound
//! every wait of the transport, also the wait when libgit2 frees a stream.

mod session;
mod transport;

pub use transport::{RegisterError, register};
