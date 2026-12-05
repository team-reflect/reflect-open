//! An SSH transport for libgit2 that runs the `ssh` program of the system.
//!
//! libgit2 sends `ssh://`, `ssh+git://`, `git+ssh://` and scp-style
//! `[user@]host:path` remotes through `ssh`, which runs `git-upload-pack` or
//! `git-receive-pack` on the remote. OpenSSH reads its own config, keys, agent
//! and known hosts. It never asks: a host that needs a password fails, and
//! an unknown host key fails unless `StrictHostKeyChecking` accepts it. The
//! `credentials` and `certificate_check` callbacks of git2 have no effect.
#![cfg(unix)]

mod command;
mod process;
mod transport;

pub use transport::{Config, RegisterError, register};
