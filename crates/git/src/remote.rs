//! Network operations: fetch and push over HTTPS or SSH. Android and iOS have
//! HTTPS only.
//!
//! Credentials go through libgit2's credential callback, never into the
//! remote URL, so they never touch `.git/config` or disk. A per-call
//! [`GitCredential`] authenticates over HTTPS. On macOS and Linux the `ssh`
//! program of the system authenticates SSH remotes; on Windows libssh2 uses
//! the SSH agent.

use std::cell::RefCell;
use std::net::Ipv6Addr;
use std::path::Path;
use std::time::Instant;

use git2::{
    Cred, CredentialType, Direction, FetchOptions, PushOptions, RemoteCallbacks, Repository,
};

use reflect_types::{AppError, AppResult, GitCredential, PushOutcome, RemoteDelta, RemoteTip};

use super::repo::{current_branch, open_existing};

/// Pick a credential for one callback invocation.
///
/// A [`GitCredential`] is HTTPS basic auth, offered once and for no other
/// credential type: libgit2 re-invokes the callback after a rejection. Without
/// one, answer a username probe, then offer the SSH agent once. Errors carry
/// `ErrorCode::Auth` so they classify as `AppError::Auth`.
fn resolve_credential(
    credential: Option<&GitCredential>,
    username_from_url: Option<&str>,
    allowed: CredentialType,
    tried: &mut Tried,
) -> Result<Cred, git2::Error> {
    use git2::{ErrorClass, ErrorCode};
    if let Some(credential) = credential {
        if !allowed.contains(CredentialType::USER_PASS_PLAINTEXT) {
            return Err(git2::Error::new(
                ErrorCode::Auth,
                ErrorClass::Callback,
                "the remote requires an unsupported credential type (a stored sign-in is HTTPS-only)",
            ));
        }
        if tried.credential {
            return Err(git2::Error::new(
                ErrorCode::Auth,
                ErrorClass::Http,
                "the Git host rejected the username and access token or password",
            ));
        }
        tried.credential = true;
        return Cred::userpass_plaintext(&credential.username, &credential.secret);
    }
    // SSH asks in two rounds: first the username alone (`ssh://host/…` URLs
    // that don't carry one), then a key for it.
    if allowed.contains(CredentialType::USERNAME) {
        return Cred::username(username_from_url.unwrap_or("git"));
    }
    if allowed.contains(CredentialType::SSH_KEY) {
        if tried.ssh_agent {
            return Err(git2::Error::new(
                ErrorCode::Auth,
                ErrorClass::Ssh,
                "the SSH agent offered no key this host accepts — `ssh-add` the right key, then check `ssh -T git@<host>` works",
            ));
        }
        tried.ssh_agent = true;
        return Cred::ssh_key_from_agent(username_from_url.unwrap_or("git"));
    }
    if allowed.contains(CredentialType::USER_PASS_PLAINTEXT) {
        return Err(git2::Error::new(
            ErrorCode::Auth,
            ErrorClass::Http,
            "no sign-in is stored for this host; add one in Settings → Sync for the repository’s https address",
        ));
    }
    Err(git2::Error::new(
        ErrorCode::Auth,
        ErrorClass::Callback,
        "the remote requires an unsupported credential type",
    ))
}

/// Which answers one connection has already offered (each exactly once).
#[derive(Default)]
struct Tried {
    credential: bool,
    ssh_agent: bool,
}

/// Where an `http(s)://` URL points: scheme, host and effective port, the
/// three parts a stored sign-in is bound to. `None` for every other URL
/// form, and for an http(s) URL this parser cannot read.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct HttpOrigin {
    pub scheme: String,
    pub host: String,
    pub port: u16,
}

pub(super) fn http_origin(url: &str) -> Option<HttpOrigin> {
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let default_port = match scheme.as_str() {
        "https" => 443,
        "http" => 80,
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit('@').next()?;
    let (host, port) = match host_port.strip_prefix('[') {
        // A bracketed IPv6 literal is stored in its canonical form, so
        // `[::1]` and `[0:0:0:0:0:0:0:1]` compare equal, and keeps its
        // brackets so it never compares equal to a host name.
        Some(bracketed) => {
            let (address, after) = bracketed.split_once(']')?;
            let address: Ipv6Addr = address.parse().ok()?;
            let port = match after.strip_prefix(':') {
                Some(port) => port.parse().ok()?,
                None if after.is_empty() => default_port,
                None => return None,
            };
            (format!("[{address}]"), port)
        }
        None => match host_port.rsplit_once(':') {
            // An unbracketed IPv6 literal, or any other host with a colon
            // in it, is not a readable origin.
            Some((host, _)) if host.contains(':') => return None,
            Some((host, port)) => (host.to_ascii_lowercase(), port.parse().ok()?),
            None => (host_port.to_ascii_lowercase(), default_port),
        },
    };
    (!host.is_empty()).then_some(HttpOrigin { scheme, host, port })
}

/// `RemoteCallbacks` with the credential chain.
///
/// A [`GitCredential`] is only ever presented to its own `origin`, checked
/// against the URL of each request that asks for it. That holds whatever the
/// remote points at: a remote moved to another host after the sign-in was
/// picked, or a redirect to another host or to plain http, gets nothing.
fn callbacks_with_credentials<'cb>(credential: Option<GitCredential>) -> RemoteCallbacks<'cb> {
    let mut callbacks = RemoteCallbacks::new();
    let mut tried = Tried::default();
    let expected = credential
        .as_ref()
        .and_then(|credential| http_origin(&credential.origin));
    callbacks.credentials(move |url, username_from_url, allowed| {
        if credential.is_some() {
            guard_origin(expected.as_ref(), url)?;
        }
        resolve_credential(credential.as_ref(), username_from_url, allowed, &mut tried)
    });
    callbacks
}

/// Refuse to present a sign-in anywhere but the origin it was stored for.
/// With no readable origin to compare against (an origin the parser rejects)
/// the sign-in is withheld rather than sent.
pub(super) fn guard_origin(expected: Option<&HttpOrigin>, url: &str) -> Result<(), git2::Error> {
    let Some(expected) = expected else {
        return Err(git2::Error::new(
            git2::ErrorCode::Auth,
            git2::ErrorClass::Http,
            "the stored sign-in has no readable http(s) origin, so it was not sent",
        ));
    };
    if http_origin(url).as_ref() != Some(expected) {
        return Err(git2::Error::new(
            git2::ErrorCode::Auth,
            git2::ErrorClass::Http,
            "the remote’s scheme, host or port differs from the stored sign-in’s, so it was not sent",
        ));
    }
    Ok(())
}

/// `origin`, refused when the URL that `direction` uses has no transport.
fn origin(repo: &Repository, direction: Direction) -> AppResult<git2::Remote<'_>> {
    let remote = repo
        .find_remote("origin")
        .map_err(|_| AppError::not_found("no backup remote is configured for this graph"))?;
    let url = match direction {
        Direction::Push => remote.pushurl().ok().flatten(),
        Direction::Fetch => None,
    };
    check_transport(url.or(remote.url().ok()).unwrap_or_default())?;
    Ok(remote)
}

/// An SSH URL: `ssh://`, `ssh+git://`, `git+ssh://`, or the scp form
/// `[user@]host:path`, as libgit2 reads them.
pub(super) fn is_ssh_url(url: &str) -> bool {
    match url
        .split_once("://")
        .filter(|(scheme, _)| is_scheme(scheme))
    {
        Some((scheme, _)) => matches!(
            scheme.to_ascii_lowercase().as_str(),
            "ssh" | "ssh+git" | "git+ssh"
        ),
        None => url
            .find(':')
            .is_some_and(|colon| !url[..colon].contains('/') && colon > 0),
    }
}

/// A URL scheme: a letter, then letters, digits, `+`, `-` or `.`.
fn is_scheme(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_alphabetic())
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
}

/// Refuses an SSH remote on a platform without SSH.
fn check_transport(url: &str) -> AppResult<()> {
    if cfg!(any(target_os = "android", target_os = "ios")) && is_ssh_url(url) {
        return Err(AppError::Auth {
            message: "SSH remotes work in the desktop app only; use the repository's https address"
                .to_owned(),
        });
    }
    Ok(())
}

/// Fetch `origin` (configured refspecs) and report ahead/behind for the
/// current branch.
pub(super) fn fetch(root: &Path, credential: Option<GitCredential>) -> AppResult<RemoteDelta> {
    let repo = open_existing(root)?;
    {
        let mut remote = origin(&repo, Direction::Fetch)?;
        let mut opts = FetchOptions::new();
        opts.remote_callbacks(callbacks_with_credentials(credential));
        let started = Instant::now();
        remote.fetch(&[] as &[&str], Some(&mut opts), None)?;
        let stats = remote.stats();
        tracing::info!(
            received_objects = stats.received_objects(),
            received_bytes = stats.received_bytes(),
            elapsed_ms = started.elapsed().as_millis() as u64,
            "git_fetch"
        );
    }
    local_delta(&repo)
}

/// Read the current branch's tip from the remote ref advertisement, without
/// downloading objects or touching the working tree. `url` probes a remote
/// that is not `origin` (a connect checks a sign-in before it stores
/// anything); `None` asks `origin`.
pub(super) fn remote_head(
    root: &Path,
    url: Option<&str>,
    credential: Option<GitCredential>,
) -> AppResult<RemoteTip> {
    let repo = open_existing(root)?;
    let branch = current_branch(&repo)?;
    let ref_name = format!("refs/heads/{branch}");
    let mut remote = match url {
        Some(url) => {
            check_transport(url)?;
            repo.remote_anonymous(url)?
        }
        None => origin(&repo, Direction::Fetch)?,
    };
    let callbacks = callbacks_with_credentials(credential);
    remote.connect_auth(Direction::Fetch, Some(callbacks), None)?;
    let default_branch = remote
        .default_branch()
        .ok()
        .and_then(|name| name.as_str().ok().map(str::to_string))
        .map(|name| name.trim_start_matches("refs/heads/").to_string());
    let remote_oid = remote
        .list()?
        .iter()
        .find(|head| head.name() == ref_name)
        .map(|head| head.oid().to_string());
    remote.disconnect()?;
    let tracking_oid = repo
        .refname_to_id(&format!("refs/remotes/origin/{branch}"))
        .ok()
        .map(|oid| oid.to_string());
    Ok(RemoteTip {
        remote_oid,
        tracking_oid,
        default_branch,
    })
}

/// Ahead/behind vs the already-fetched `origin/<branch>`; tolerates the unborn
/// and never-pushed cases (a fresh backup repo has no remote branch yet).
pub(super) fn local_delta(repo: &Repository) -> AppResult<RemoteDelta> {
    let branch = current_branch(repo)?;
    let local = repo.refname_to_id(&format!("refs/heads/{branch}")).ok();
    let remote = repo
        .refname_to_id(&format!("refs/remotes/origin/{branch}"))
        .ok();
    match (local, remote) {
        (Some(local), Some(remote)) => {
            let (ahead, behind) = repo.graph_ahead_behind(local, remote)?;
            Ok(RemoteDelta { ahead, behind })
        }
        (Some(local), None) => Ok(RemoteDelta {
            ahead: count_commits(repo, local)?,
            behind: 0,
        }),
        (None, Some(remote)) => Ok(RemoteDelta {
            ahead: 0,
            behind: count_commits(repo, remote)?,
        }),
        (None, None) => Ok(RemoteDelta {
            ahead: 0,
            behind: 0,
        }),
    }
}

fn count_commits(repo: &Repository, from: git2::Oid) -> AppResult<usize> {
    let mut walk = repo.revwalk()?;
    walk.push(from)?;
    Ok(walk.filter_map(Result::ok).count())
}

/// Clone `url` into `target`. git2 refuses a non-empty directory, so a
/// restore never writes into a folder that has content.
pub(super) fn clone(url: &str, target: &Path, credential: Option<GitCredential>) -> AppResult<()> {
    check_transport(url)?;
    let mut fetch_options = FetchOptions::new();
    fetch_options.remote_callbacks(callbacks_with_credentials(credential));
    git2::build::RepoBuilder::new()
        .fetch_options(fetch_options)
        .clone(url, target)?;
    Ok(())
}

/// Push the current branch to `origin`. Rejections come back as data, not
/// errors.
pub(super) fn push(root: &Path, credential: Option<GitCredential>) -> AppResult<PushOutcome> {
    let repo = open_existing(root)?;
    let branch = current_branch(&repo)?;
    let mut remote = origin(&repo, Direction::Push)?;

    let rejection: RefCell<Option<String>> = RefCell::new(None);
    let sideband: RefCell<String> = RefCell::new(String::new());
    let result = {
        let mut callbacks = callbacks_with_credentials(credential);
        callbacks.push_update_reference(|_refname, status| {
            if let Some(message) = status {
                *rejection.borrow_mut() = Some(message.to_string());
            }
            Ok(())
        });
        // GitHub explains pre-receive declines (push protection, size limits)
        // on the sideband channel; capture it so rejections are actionable.
        callbacks.sideband_progress(|data| {
            sideband
                .borrow_mut()
                .push_str(&String::from_utf8_lossy(data));
            true
        });
        let mut opts = PushOptions::new();
        opts.remote_callbacks(callbacks);
        let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
        remote.push(&[refspec.as_str()], Some(&mut opts))
    };

    let rejection = rejection.into_inner();
    let sideband = sideband.into_inner();
    match result {
        Ok(()) => match rejection {
            None => Ok(PushOutcome {
                pushed: true,
                non_fast_forward: false,
                rejection_message: None,
            }),
            Some(message) => Ok(classify_rejection(message, &sideband)),
        },
        Err(err) if err.code() == git2::ErrorCode::NotFastForward => Ok(PushOutcome {
            pushed: false,
            non_fast_forward: true,
            rejection_message: Some(err.message().to_string()),
        }),
        Err(err) => {
            if let Some(message) = rejection {
                return Ok(classify_rejection(message, &sideband));
            }
            Err(AppError::from(err))
        }
    }
}

fn classify_rejection(message: String, sideband: &str) -> PushOutcome {
    let lowered = message.to_lowercase();
    let non_fast_forward = lowered.contains("non-fast-forward")
        || lowered.contains("fetch first")
        || lowered.contains("cannot lock ref");
    let detail = sideband.trim();
    let full = if detail.is_empty() {
        message
    } else {
        format!("{message}\n{detail}")
    };
    PushOutcome {
        pushed: false,
        non_fast_forward,
        rejection_message: Some(full),
    }
}

#[cfg(test)]
mod url_tests {
    use super::is_ssh_url;

    #[test]
    fn tells_ssh_urls_apart() {
        for url in [
            "ssh://git@host/repo",
            "SSH://host/repo",
            "git+ssh://host/repo",
            "ssh+git://host/repo",
            "git@github.com:ada/notes.git",
            "host:repo",
            "git@host:archive://repo.git",
        ] {
            assert!(is_ssh_url(url), "{url}");
        }
        for url in [
            "https://github.com/ada/notes.git",
            "file:///srv/notes.git",
            "/Volumes/NAS/notes.git",
            "./dir/host:repo",
        ] {
            assert!(!is_ssh_url(url), "{url}");
        }
    }
}

#[cfg(test)]
mod credential_tests {
    use git2::{Cred, CredentialType, ErrorCode};

    use reflect_types::GitCredential;

    use super::{Tried, guard_origin, http_origin, resolve_credential};

    fn github() -> GitCredential {
        GitCredential {
            origin: "https://github.com".to_string(),
            username: "x-access-token".to_string(),
            secret: "ghs_token".to_string(),
        }
    }

    // `Cred` implements no `Debug`, so unwrap/expect can't print it.
    fn expect_ok(result: Result<Cred, git2::Error>) {
        if let Err(err) = result {
            panic!("expected a credential: {err}");
        }
    }

    fn expect_err(result: Result<Cred, git2::Error>) -> git2::Error {
        match result {
            Ok(_) => panic!("expected an error, got a credential"),
            Err(err) => err,
        }
    }

    #[test]
    fn credential_authenticates_https() {
        let mut tried = Tried::default();
        expect_ok(resolve_credential(
            Some(&github()),
            None,
            CredentialType::USER_PASS_PLAINTEXT,
            &mut tried,
        ));
        assert!(tried.credential);
    }

    #[test]
    fn credential_is_offered_once_then_errors_actionably() {
        let mut tried = Tried::default();
        expect_ok(resolve_credential(
            Some(&github()),
            None,
            CredentialType::USER_PASS_PLAINTEXT,
            &mut tried,
        ));
        let err = expect_err(resolve_credential(
            Some(&github()),
            None,
            CredentialType::USER_PASS_PLAINTEXT,
            &mut tried,
        ));
        assert_eq!(err.code(), ErrorCode::Auth);
        assert!(
            err.message()
                .contains("rejected the username and access token"),
            "{err}"
        );
    }

    #[test]
    fn credential_is_never_offered_to_non_https_transports() {
        let mut tried = Tried::default();
        let err = expect_err(resolve_credential(
            Some(&github()),
            Some("git"),
            CredentialType::SSH_KEY,
            &mut tried,
        ));
        assert_eq!(err.code(), ErrorCode::Auth);
        assert!(err.message().contains("HTTPS-only"), "{err}");
        assert!(
            !tried.ssh_agent,
            "the agent must not be consulted on the sign-in path"
        );
    }

    #[test]
    fn ssh_username_probe_is_answered() {
        let mut tried = Tried::default();
        expect_ok(resolve_credential(
            None,
            None,
            CredentialType::USERNAME,
            &mut tried,
        ));
        assert!(!tried.ssh_agent);
    }

    #[test]
    fn ssh_agent_is_offered_once_then_errors_actionably() {
        let mut tried = Tried::default();
        expect_ok(resolve_credential(
            None,
            Some("git"),
            CredentialType::SSH_KEY,
            &mut tried,
        ));
        assert!(tried.ssh_agent);

        let err = expect_err(resolve_credential(
            None,
            Some("git"),
            CredentialType::SSH_KEY,
            &mut tried,
        ));
        assert_eq!(err.code(), ErrorCode::Auth);
        assert!(err.message().contains("ssh-add"), "{err}");
    }

    #[test]
    fn generic_https_without_a_sign_in_names_the_fix() {
        let mut tried = Tried::default();
        let err = expect_err(resolve_credential(
            None,
            None,
            CredentialType::USER_PASS_PLAINTEXT,
            &mut tried,
        ));
        assert_eq!(err.code(), ErrorCode::Auth);
        assert!(err.message().contains("no sign-in is stored"), "{err}");
    }

    #[test]
    fn a_sign_in_is_only_sent_to_its_own_origin() {
        let gitlab = GitCredential {
            origin: "https://gitlab.com".to_string(),
            ..github()
        };
        let expected = http_origin(&gitlab.origin);
        assert!(
            guard_origin(
                expected.as_ref(),
                "https://gitlab.com/alex/notes.git/info/refs"
            )
            .is_ok()
        );
        assert!(guard_origin(expected.as_ref(), "https://GITLAB.com:443/alex/notes.git").is_ok());
        // Another host, whether the remote was moved there or redirects there.
        let err = guard_origin(expected.as_ref(), "https://evil.example/alex/notes.git")
            .expect_err("another host must be refused");
        assert_eq!(err.code(), ErrorCode::Auth);
        assert!(
            err.message().contains("differs from the stored sign-in"),
            "{err}"
        );
        let err = guard_origin(
            http_origin(&github().origin).as_ref(),
            "https://gitlab.com/alex/notes.git",
        )
        .expect_err("the GitHub sign-in must never reach another host");
        assert!(
            err.message().contains("differs from the stored sign-in"),
            "{err}"
        );
        let err = guard_origin(expected.as_ref(), "http://gitlab.com/alex/notes.git")
            .expect_err("plain http must be refused");
        assert!(
            err.message().contains("differs from the stored sign-in"),
            "{err}"
        );
        // A sign-in with no readable origin is never sent.
        let err = guard_origin(None, "https://anything.example/x")
            .expect_err("an unreadable origin must withhold the sign-in");
        assert_eq!(err.code(), ErrorCode::Auth);
        assert!(err.message().contains("no readable"), "{err}");
    }

    #[test]
    fn unsupported_credential_types_error_with_auth() {
        let mut tried = Tried::default();
        let err = expect_err(resolve_credential(
            None,
            None,
            CredentialType::SSH_INTERACTIVE,
            &mut tried,
        ));
        assert_eq!(err.code(), ErrorCode::Auth);
    }
}
