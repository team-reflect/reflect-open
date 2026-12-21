//! The libgit2 side: the registration, the smart subtransport and its stream.

use std::ffi::OsString;
use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::time::Duration;

use git2::Error;
use git2::transport::{self, Service, SmartSubtransport, SmartSubtransportStream, Transport};

use crate::command::Remote;
use crate::process::{Failure, Process};

/// How the transport runs `ssh`.
#[derive(Clone, Debug)]
pub struct Config {
    /// The `ssh` program: a path, or a name that `PATH` finds.
    pub program: PathBuf,
    /// Arguments before the host, after the options of the transport.
    pub extra_args: Vec<OsString>,
    /// `ConnectTimeout` of `ssh`, in whole seconds.
    pub connect_timeout: Duration,
    /// The longest silence of the remote while libgit2 waits for it. A
    /// silent `ssh` is killed.
    pub idle_timeout: Duration,
}

/// Sends the SSH remotes of libgit2 through the `ssh` program of `config`.
///
/// The registration replaces the SSH transport of libgit2 for the whole
/// process, and it lasts for the process.
///
/// # Errors
///
/// Fails when libgit2 holds a registered transport for one of the schemes
/// already.
///
/// # Safety
///
/// No other thread calls into libgit2, directly or through git2, during the
/// call. The process ignores `SIGPIPE`, as a Rust binary does, so a write to
/// an `ssh` that exited returns an error.
pub unsafe fn register(config: Config) -> Result<(), Error> {
    for scheme in ["ssh", "ssh+git", "git+ssh"] {
        let config = config.clone();
        // SAFETY: the caller keeps other threads out of libgit2.
        unsafe {
            transport::register(scheme, move |remote| {
                // One `ssh` carries the whole conversation.
                Transport::smart(remote, false, Subtransport(config.clone()))
            })?;
        }
    }
    Ok(())
}

struct Subtransport(Config);

impl SmartSubtransport for Subtransport {
    /// Starts `ssh` for the advertisement of a service. git2 gives the same
    /// stream to the service itself.
    fn action(
        &self,
        url: &str,
        service: Service,
    ) -> Result<Box<dyn SmartSubtransportStream>, Error> {
        let program = match service {
            Service::UploadPackLs | Service::UploadPack => "git-upload-pack",
            Service::ReceivePackLs | Service::ReceivePack => "git-receive-pack",
        };
        let remote = Remote::parse(url).map_err(Failure::Ssh)?;
        let mut process = Process::spawn(&self.0, remote.arguments(&self.0, program), &remote)?;
        // The remote speaks first. An error keeps its code and class only here.
        // TODO: remove this wait when `Transport::smart` of git2 keeps the
        // code and class of a stream error.
        process.wait_for_output()?;
        Ok(Box::new(process))
    }

    fn close(&self) -> Result<(), Error> {
        Ok(())
    }
}

impl Read for Process {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.receive(buffer).map_err(io_error)
    }
}

impl Write for Process {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        self.send(data).map_err(io_error)?;
        Ok(data.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn io_error(failure: Failure) -> io::Error {
    io::Error::other(Error::from(failure).message().to_owned())
}
