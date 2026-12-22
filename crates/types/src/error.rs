//! The shared error contract every native command returns.
//!
//! Serializes to `{ "kind": "...", "message": "..." }` — matching the zod
//! `AppError` discriminated union in `@reflect/core`, so the frontend can branch
//! on `kind` with a type guard instead of inspecting opaque strings.

use serde::Serialize;

// The enum mirrors the full TS `AppError` contract. `Unknown` is also the
// fail-loud answer from the embedding stand-in on platforms without an
// embedding runtime.
#[allow(dead_code)]
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "codegen", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AppError {
    /// Filesystem / IO failure.
    Io {
        message: String,
        /// The libgit2 error code when the failure came from `git2`.
        #[serde(skip)]
        git_code: Option<i32>,
        /// The SQLite extended result code when the failure came from SQLite.
        #[serde(skip)]
        sqlite_code: Option<i32>,
    },
    /// A requested note or file does not exist.
    NotFound { message: String },
    /// A path escaped the graph root (security guard).
    Traversal { message: String },
    /// An operation needs an open graph but none is set.
    NoGraph { message: String },
    /// Parse / validation failure.
    Parse { message: String },
    /// A remote rejected our credentials (token invalid/expired/insufficient).
    Auth { message: String },
    /// The remote is unreachable (offline, DNS, timeout) — retryable.
    Network { message: String },
    /// The graph's index comes from a newer app whose schema this app cannot use.
    IndexTooNew { message: String },
    /// Anything not covered above.
    Unknown { message: String },
}

impl AppError {
    pub fn io(message: impl Into<String>) -> Self {
        Self::Io {
            message: message.into(),
            git_code: None,
            sqlite_code: None,
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::NotFound {
            message: message.into(),
        }
    }

    pub fn traversal(message: impl Into<String>) -> Self {
        Self::Traversal {
            message: message.into(),
        }
    }

    pub fn parse(message: impl Into<String>) -> Self {
        Self::Parse {
            message: message.into(),
        }
    }

    pub fn no_graph() -> Self {
        Self::NoGraph {
            message: "No graph is open".into(),
        }
    }
}

impl AppError {
    /// The libgit2 error code, when this error came from `git2`.
    pub fn git_code(&self) -> Option<i32> {
        match self {
            Self::Io { git_code, .. } => *git_code,
            _ => None,
        }
    }

    /// The SQLite extended result code, when this error came from SQLite.
    pub fn sqlite_code(&self) -> Option<i32> {
        match self {
            Self::Io { sqlite_code, .. } => *sqlite_code,
            _ => None,
        }
    }

    pub fn message(&self) -> &str {
        match self {
            Self::Io { message, .. }
            | Self::NotFound { message }
            | Self::Traversal { message }
            | Self::NoGraph { message }
            | Self::Parse { message }
            | Self::Auth { message }
            | Self::Network { message }
            | Self::IndexTooNew { message }
            | Self::Unknown { message } => message,
        }
    }
}

#[cfg(feature = "git2")]
impl From<git2::Error> for AppError {
    fn from(err: git2::Error) -> Self {
        use git2::{ErrorClass, ErrorCode};
        let message = err.message().to_string();
        // libgit2 reports HTTP auth failures inconsistently (code, class, or
        // message), so classify with all three. The Net class means the remote
        // was unreachable and maps to the retryable Network kind. The HTTP
        // matches anchor on libgit2's "status code: NNN" phrasing, so a 401 or
        // 403 inside an oid or a filename never matches. GitHub also answers
        // 403 for secondary rate limits; that misclassification is not sticky,
        // because the auth state never blocks the next cycle's retry.
        //
        // SSH (Plan 16): Certificate code = host-key verification failure, and
        // Ssh-class errors (rejected keys, no `ssh` program, a remote that
        // refuses the repository) are all fixed by user action, so they
        // surface as Auth (needs attention) rather than retrying as Network.
        // An ssh *connectivity* failure carries the Net class and still lands
        // in Network.
        //
        // A libgit2 build without a transport for the remote's scheme (ssh on
        // Android) fails with the Net class, but no retry fixes it. The same
        // holds for a remote with another object format, which is no sign-in
        // problem.
        let lowered = message.to_lowercase();
        if lowered.contains("object ids, but the repository uses") {
            return Self::io(
                "The remote repository and this graph use different object formats (SHA-1 and SHA-256). Connect a repository with the same format as this graph.",
            );
        }
        if err.code() == ErrorCode::Auth
            || err.code() == ErrorCode::Certificate
            || err.class() == ErrorClass::Ssh
            || lowered.contains("status code: 401")
            || lowered.contains("status code: 403")
            || lowered.contains("authentication")
            || lowered.contains("authorization")
            || lowered.contains("unsupported url protocol")
        {
            return Self::Auth { message };
        }
        if err.class() == ErrorClass::Net {
            return Self::Network { message };
        }
        Self::Io {
            message,
            git_code: Some(err.raw_code()),
            sqlite_code: None,
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        if err.kind() == std::io::ErrorKind::NotFound {
            Self::NotFound {
                message: err.to_string(),
            }
        } else {
            Self::Io {
                message: err.to_string(),
                git_code: None,
                sqlite_code: None,
            }
        }
    }
}

#[cfg(feature = "rusqlite")]
impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Io {
            message: err.to_string(),
            git_code: None,
            sqlite_code: err.sqlite_extended_error_code(),
        }
    }
}

/// Timeouts, connection failures and a body cut off mid-transfer are
/// `Network`, so the caller may retry.
#[cfg(feature = "reqwest")]
impl From<reqwest::Error> for AppError {
    fn from(err: reqwest::Error) -> Self {
        // `Response::chunk` reports a cut-off body as a decode error whose
        // source chain holds the transport's `io::Error`.
        let mut source = std::error::Error::source(&err);
        let mut transport = false;
        while let Some(inner) = source {
            transport |= inner.is::<std::io::Error>();
            source = inner.source();
        }
        if err.is_timeout() || err.is_connect() || err.is_request() || err.is_body() || transport {
            Self::Network {
                message: err.to_string(),
            }
        } else {
            Self::io(err.to_string())
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(all(test, feature = "git2"))]
mod tests {
    use super::AppError;
    use git2::{ErrorClass, ErrorCode};

    fn classify(code: ErrorCode, class: ErrorClass, message: &str) -> AppError {
        AppError::from(git2::Error::new(code, class, message))
    }

    #[test]
    fn git_auth_failures_classify_as_auth() {
        let cases = [
            classify(ErrorCode::Auth, ErrorClass::Http, "authentication required"),
            classify(
                ErrorCode::GenericError,
                ErrorClass::Http,
                "unexpected http status code: 401",
            ),
            classify(
                ErrorCode::GenericError,
                ErrorClass::Http,
                "request failed with status code: 403",
            ),
        ];
        for error in cases {
            assert!(matches!(error, AppError::Auth { .. }), "{error:?}");
        }
    }

    #[test]
    fn ssh_failures_classify_as_auth() {
        // All user-fixable: unknown host key, no agent, no accepted key.
        let cases = [
            classify(
                ErrorCode::Certificate,
                ErrorClass::Ssh,
                "remote host key is not registered in known_hosts",
            ),
            classify(
                ErrorCode::GenericError,
                ErrorClass::Ssh,
                "failed to connect to ssh agent",
            ),
            classify(ErrorCode::Auth, ErrorClass::Ssh, "no key this host accepts"),
            classify(
                ErrorCode::GenericError,
                ErrorClass::Net,
                "unsupported URL protocol",
            ),
        ];
        for error in cases {
            assert!(matches!(error, AppError::Auth { .. }), "{error:?}");
        }
    }

    #[test]
    fn git_network_failures_classify_as_network() {
        let error = classify(
            ErrorCode::GenericError,
            ErrorClass::Net,
            "failed to resolve address for github.com",
        );
        assert!(matches!(error, AppError::Network { .. }), "{error:?}");
    }

    #[test]
    fn other_git_failures_classify_as_io() {
        let error = classify(ErrorCode::NotFound, ErrorClass::Odb, "object not found");
        assert!(matches!(error, AppError::Io { .. }), "{error:?}");
    }

    #[test]
    fn incidental_status_code_digits_do_not_classify_as_auth() {
        // "403" inside an oid/filename must not read as an HTTP status.
        let error = classify(
            ErrorCode::NotFound,
            ErrorClass::Odb,
            "object 403fa1b2 not found",
        );
        assert!(matches!(error, AppError::Io { .. }), "{error:?}");
    }
}
