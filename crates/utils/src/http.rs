//! The `reqwest` client setup that every crate shares.

/// Returns a `reqwest` client builder whose TLS uses the ring crypto provider.
///
/// It installs ring as the process-wide rustls provider if no provider is
/// installed yet.
#[expect(
    clippy::disallowed_methods,
    reason = "the one place that creates a `reqwest` client builder"
)]
pub fn client_builder() -> reqwest::ClientBuilder {
    #[expect(
        deprecated,
        reason = "TODO: remove ring. rustls deprecated the ring provider for lacking post-quantum key exchange https://github.com/rustls/rustls/pull/3487"
    )]
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
}
