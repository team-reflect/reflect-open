//! The remote of an SSH URL and the `ssh` command line that reaches it, as in
//! `parse_connect_url` and `git_connect` of Git's `connect.c`.

use std::ffi::OsString;
use std::time::Duration;

use percent_encoding::percent_decode_str;

use crate::transport::Config;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Remote {
    pub(crate) user: Option<String>,
    pub(crate) host: String,
    pub(crate) port: Option<u16>,
    pub(crate) path: String,
}

impl Remote {
    /// Reads `ssh://[user@]host[:port]/path` (and its `ssh+git` and `git+ssh`
    /// schemes), or the scp form `[user@]host:path`. The URL form is
    /// percent-decoded, the scp form is not.
    pub(crate) fn parse(url: &str) -> Result<Self, String> {
        let invalid = |reason: &str| format!("'{url}' is not an SSH remote: {reason}");
        let remote = match url
            .split_once("://")
            .filter(|(scheme, _)| is_scheme(scheme))
        {
            Some((scheme, rest)) => {
                let scheme = scheme.to_ascii_lowercase();
                if !matches!(scheme.as_str(), "ssh" | "ssh+git" | "git+ssh") {
                    return Err(invalid("the scheme is not ssh"));
                }
                let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
                let (user, host_port) = split_user(authority);
                let (host, port) =
                    split_port(host_port).ok_or_else(|| invalid("the port is not a number"))?;
                let decode = |part| decode(part).ok_or_else(|| invalid("it is not UTF-8"));
                Self {
                    user: user.map(decode).transpose()?,
                    host: decode(host)?,
                    port,
                    path: home_relative(&decode(path)?).to_owned(),
                }
            }
            None => {
                let (user, rest) = split_user_scp(url);
                let (host, path) = match rest.strip_prefix('[') {
                    Some(bracketed) => {
                        let (host, after) = bracketed
                            .split_once(']')
                            .ok_or_else(|| invalid("a bracket is not closed"))?;
                        let path = after
                            .strip_prefix(':')
                            .ok_or_else(|| invalid("no ':' after the host"))?;
                        (host, path)
                    }
                    None => rest
                        .split_once(':')
                        .ok_or_else(|| invalid("no ':' after the host"))?,
                };
                if host.contains('/') {
                    return Err(invalid("it is a local path"));
                }
                Self {
                    user: user.map(str::to_owned),
                    host: host.to_owned(),
                    port: None,
                    path: home_relative(path).to_owned(),
                }
            }
        };
        remote.check().map_err(invalid)?;
        Ok(remote)
    }

    /// Refuses a part that `ssh` or the remote shell could read as something
    /// else.
    fn check(&self) -> Result<(), &'static str> {
        if self.host.is_empty() {
            return Err("the host is empty");
        }
        if self.path.is_empty() {
            return Err("the path is empty");
        }
        let parts = [Some(&self.host), self.user.as_ref(), Some(&self.path)];
        if parts
            .into_iter()
            .flatten()
            .any(|part| part.starts_with('-'))
        {
            return Err("a part starts with '-'");
        }
        // `ssh` puts the host and the user into the commands of its config
        // (`%h`, `%r`), which a shell runs.
        if !is_host(&self.host) {
            return Err("the host holds a character that is not in a host name");
        }
        let user_character = |c: char| c.is_ascii_alphanumeric() || "._+@-".contains(c);
        if !self
            .user
            .as_ref()
            .is_none_or(|user| user.chars().all(user_character))
        {
            return Err("the user holds a character that is not in a user name");
        }
        // Inside single quotes some shells, as fish, read `\` as an escape.
        if self.path.chars().any(|c| c.is_control() || c == '\\') {
            return Err("the path holds a control character or '\\'");
        }
        Ok(())
    }

    /// The `ssh` arguments that reach the remote from a terminal.
    pub(crate) fn login(&self) -> String {
        let port = self
            .port
            .map(|port| format!("-p {port} "))
            .unwrap_or_default();
        let user = self
            .user
            .as_ref()
            .map(|user| format!("{user}@"))
            .unwrap_or_default();
        format!("{port}{user}{}", self.host)
    }

    /// The arguments of `ssh` that run `service` on the remote.
    pub(crate) fn arguments(&self, config: &Config, service: &str) -> Vec<OsString> {
        let mut arguments: Vec<OsString> = Vec::new();
        for option in [
            "BatchMode=yes".to_owned(),
            format!("ConnectTimeout={}", whole_seconds(config.connect_timeout)),
            "ServerAliveInterval=15".to_owned(),
            "ServerAliveCountMax=2".to_owned(),
        ] {
            arguments.push("-o".into());
            arguments.push(option.into());
        }
        arguments.extend(config.extra_args.iter().cloned());
        if let Some(port) = self.port {
            arguments.push("-p".into());
            arguments.push(port.to_string().into());
        }
        if let Some(user) = &self.user {
            arguments.push("-l".into());
            arguments.push(user.into());
        }
        // A PTY that `RequestTTY` asks for would change the protocol bytes.
        arguments.push("-T".into());
        arguments.push("--".into());
        arguments.push((&self.host).into());
        arguments.push(format!("{service} {}", quote(&self.path)).into());
        arguments
    }
}

/// A URL scheme: a letter, then letters, digits, `+`, `-` or `.`.
fn is_scheme(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_alphabetic())
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
}

/// A host name or alias, or an IPv6 address with an optional `%zone`.
fn is_host(host: &str) -> bool {
    let name_character = |c: char| c.is_ascii_alphanumeric() || "._-".contains(c);
    if host.chars().all(name_character) {
        return true;
    }
    let (address, zone) = host.split_once('%').unwrap_or((host, ""));
    address.contains(':')
        && address
            .chars()
            .all(|c| c.is_ascii_hexdigit() || ":.".contains(c))
        && zone.chars().all(name_character)
}

/// `user@rest`, where the user ends at the last `@`.
fn split_user(authority: &str) -> (Option<&str>, &str) {
    match authority.rsplit_once('@') {
        Some((user, rest)) => (Some(user).filter(|user| !user.is_empty()), rest),
        None => (None, authority),
    }
}

/// `user@rest` of the scp form, where the user ends at the last `@` before
/// the `:` of the path, as `ssh` reads it.
fn split_user_scp(url: &str) -> (Option<&str>, &str) {
    let end = url.find(':').unwrap_or(url.len());
    match url[..end].rfind('@') {
        Some(at) => (
            Some(&url[..at]).filter(|user| !user.is_empty()),
            &url[at + 1..],
        ),
        None => (None, url),
    }
}

/// `host[:port]` or `[host][:port]`. `None` for a port that is not a number.
fn split_port(host_port: &str) -> Option<(&str, Option<u16>)> {
    let (host, port) = match host_port.strip_prefix('[') {
        Some(bracketed) => {
            let (host, after) = bracketed.split_once(']')?;
            let port = match after {
                "" => None,
                _ => Some(after.strip_prefix(':')?),
            };
            (host, port)
        }
        None => match host_port.split_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (host_port, None),
        },
    };
    let port = match port {
        // `ssh://host:/path` has no port, as in Git.
        Some("") | None => None,
        Some(port) => Some(port.parse().ok().filter(|&port| port != 0)?),
    };
    Some((host, port))
}

/// `/~user/repo` is relative to a home directory, as in Git.
fn home_relative(path: &str) -> &str {
    path.strip_prefix('/')
        .filter(|path| path.starts_with('~'))
        .unwrap_or(path)
}

fn decode(part: &str) -> Option<String> {
    percent_decode_str(part)
        .decode_utf8()
        .ok()
        .map(|part| part.into_owned())
}

fn whole_seconds(duration: Duration) -> u64 {
    duration.as_secs().max(1)
}

/// Quotes `text` for a POSIX shell, as `sq_quote_buf` in Git's `quote.c`.
pub(crate) fn quote(text: &str) -> String {
    let mut quoted = String::with_capacity(text.len() + 2);
    quoted.push('\'');
    for character in text.chars() {
        match character {
            '\'' => quoted.push_str("'\\''"),
            '!' => quoted.push_str("'\\!'"),
            other => quoted.push(other),
        }
    }
    quoted.push('\'');
    quoted
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn remote(user: Option<&str>, host: &str, port: Option<u16>, path: &str) -> Remote {
        Remote {
            user: user.map(str::to_owned),
            host: host.to_owned(),
            port,
            path: path.to_owned(),
        }
    }

    #[test]
    fn parses_the_url_forms_of_git() {
        let cases = [
            (
                "ssh://host/repo.git",
                remote(None, "host", None, "/repo.git"),
            ),
            (
                "ssh://git@host:2222/a/b.git",
                remote(Some("git"), "host", Some(2222), "/a/b.git"),
            ),
            ("ssh+git://host/repo", remote(None, "host", None, "/repo")),
            ("SSH://host/repo", remote(None, "host", None, "/repo")),
            ("git+ssh://host/repo", remote(None, "host", None, "/repo")),
            ("ssh://host:/repo", remote(None, "host", None, "/repo")),
            ("ssh://host/~/repo", remote(None, "host", None, "~/repo")),
            (
                "ssh://host/~ada/repo",
                remote(None, "host", None, "~ada/repo"),
            ),
            (
                "ssh://[::1]:22/repo",
                remote(None, "::1", Some(22), "/repo"),
            ),
            (
                "ssh://a%40b@host/my%20repo",
                remote(Some("a@b"), "host", None, "/my repo"),
            ),
            ("ssh://@host/repo", remote(None, "host", None, "/repo")),
            (
                "git@github.com:ada/repo.git",
                remote(Some("git"), "github.com", None, "ada/repo.git"),
            ),
            ("host:repo", remote(None, "host", None, "repo")),
            ("host:/~ada/repo", remote(None, "host", None, "~ada/repo")),
            (
                "ssh://host/%7Eada/repo",
                remote(None, "host", None, "~ada/repo"),
            ),
            (
                "git@host:archive://repo.git",
                remote(Some("git"), "host", None, "archive://repo.git"),
            ),
            ("a@b@host:repo", remote(Some("a@b"), "host", None, "repo")),
            (
                "host:/srv/my%20repo",
                remote(None, "host", None, "/srv/my%20repo"),
            ),
            ("[::1]:repo", remote(None, "::1", None, "repo")),
            ("git@[::1]:repo", remote(Some("git"), "::1", None, "repo")),
            (
                "ssh://[fe80::1%25en0]/repo",
                remote(None, "fe80::1%en0", None, "/repo"),
            ),
            (
                "ada.lovelace+git@my_host-1.example:repo",
                remote(Some("ada.lovelace+git"), "my_host-1.example", None, "repo"),
            ),
        ];
        for (url, expected) in cases {
            assert_eq!(Remote::parse(url), Ok(expected), "{url}");
        }
    }

    #[test]
    fn refuses_what_ssh_could_read_as_an_option() {
        for url in [
            "ssh://-oProxyCommand=touch%20x/repo",
            "ssh://-oProxyCommand=x@host/repo",
            "-oProxyCommand=x:repo",
            "ssh://host/repo%0Aid",
            "ssh://host%00/repo",
            "host:-repo",
            "ssh://host",
            "ssh://host:x/repo",
            "ssh://host:0/repo",
            "ssh:///repo",
            "dir/host:repo",
            "https://host/repo",
            "host:",
            "ssh://x%24%28touch%20%2Ftmp%2Fp%29.corp/repo",
            "ssh://[ssh:%2F%2Fa%250Ab%40h]/repo",
            "ssh://a%3Bb@host/repo",
            "a b@host:repo",
            "host:\\'; id #",
            "ssh://host/%FF",
            "ssh://[::1]x/repo",
        ] {
            assert!(Remote::parse(url).is_err(), "{url}");
        }
    }

    #[test]
    fn names_the_remote_for_a_terminal() {
        let remote = Remote::parse("ssh://gitea@host:2222/repo").unwrap();
        assert_eq!(remote.login(), "-p 2222 gitea@host");
        let remote = Remote::parse("host:repo").unwrap();
        assert_eq!(remote.login(), "host");
    }

    #[test]
    fn quotes_as_git() {
        assert_eq!(quote("a b"), "'a b'");
        assert_eq!(quote("it's"), "'it'\\''s'");
        assert_eq!(quote("hi!"), "'hi'\\!''");
    }

    #[test]
    fn builds_the_command_line() {
        let config = Config {
            program: PathBuf::from("ssh"),
            extra_args: vec!["-F".into(), "/dev/null".into()],
            connect_timeout: Duration::from_millis(10_500),
            idle_timeout: Duration::from_secs(30),
        };

        let arguments = remote(Some("git"), "host", Some(2222), "/a b.git")
            .arguments(&config, "git-upload-pack");

        assert_eq!(
            arguments,
            [
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=10",
                "-o",
                "ServerAliveInterval=15",
                "-o",
                "ServerAliveCountMax=2",
                "-F",
                "/dev/null",
                "-p",
                "2222",
                "-l",
                "git",
                "-T",
                "--",
                "host",
                "git-upload-pack '/a b.git'",
            ]
        );
    }
}
