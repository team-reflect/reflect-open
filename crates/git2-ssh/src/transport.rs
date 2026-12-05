//! The libgit2 side: the registration, the smart subtransport and its stream.

use std::error::Error;
use std::ffi::{CStr, CString, OsString, c_char, c_int, c_void};
use std::fmt;
use std::panic::{self, AssertUnwindSafe};
use std::path::PathBuf;
use std::ptr;
use std::slice;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use libgit2_sys as raw;

use crate::command::Remote;
use crate::process::{Failure, Process};

const SCHEMES: [&CStr; 3] = [c"ssh", c"ssh+git", c"git+ssh"];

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

/// libgit2 did not take the transport.
#[derive(Clone, Debug)]
pub struct RegisterError(String);

impl fmt::Display for RegisterError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl Error for RegisterError {}

/// libgit2 holds a pointer to `raw`, so `raw` is the first field.
#[repr(C)]
struct Subtransport {
    raw: raw::git_smart_subtransport,
    config: &'static Config,
    /// The stream of the connection. libgit2 frees it before the
    /// subtransport, and asks for it again after the reference advertisement.
    current: *mut Stream,
    /// The service that `current` advertised.
    service: raw::git_smart_service_t,
}

/// The pipes of one `ssh`. libgit2 holds a pointer to `raw`, so `raw` is the
/// first field.
#[repr(C)]
struct Stream {
    raw: raw::git_smart_subtransport_stream,
    process: Process,
}

/// Sends the SSH remotes of libgit2 through the `ssh` program of `config`.
///
/// The registration replaces the SSH transport of libgit2 for the whole
/// process, and it lasts for the process.
///
/// # Errors
///
/// Fails when the transport is registered already, or when libgit2 holds
/// another registered transport for one of the schemes.
///
/// # Safety
///
/// No other thread calls into libgit2, directly or through git2, during the
/// call. The process ignores `SIGPIPE`, as a Rust binary does, so a write to
/// an `ssh` that exited returns an error.
pub unsafe fn register(config: Config) -> Result<(), RegisterError> {
    static REGISTERED: AtomicBool = AtomicBool::new(false);
    if REGISTERED.swap(true, Ordering::SeqCst) {
        return Err(RegisterError(
            "the transport is registered already".to_owned(),
        ));
    }
    raw::init();
    let config: *mut Config = Box::into_raw(Box::new(config));
    for (i, scheme) in SCHEMES.iter().enumerate() {
        // SAFETY: `scheme` is NUL-terminated, and the caller keeps other
        // threads out of libgit2.
        let code = unsafe {
            raw::git_transport_register(scheme.as_ptr(), Some(create_transport), config.cast())
        };
        if code < 0 {
            // SAFETY: libgit2 gives its last error or null.
            let reason = unsafe { last_error() };
            // SAFETY: as above.
            let removed = SCHEMES[..i].iter().all(
                |registered| unsafe { raw::git_transport_unregister(registered.as_ptr()) } >= 0,
            );
            // A transport that is still registered keeps `config`, and the
            // registration stays done.
            if removed {
                // SAFETY: no transport holds `config` now.
                drop(unsafe { Box::from_raw(config) });
                REGISTERED.store(false, Ordering::SeqCst);
            }
            return Err(RegisterError(format!(
                "libgit2 refused the {} transport with the code {code}: {}",
                scheme.to_string_lossy(),
                reason.unwrap_or_default()
            )));
        }
    }
    Ok(())
}

/// # Safety
///
/// No other thread sets a libgit2 error on this thread.
unsafe fn last_error() -> Option<String> {
    // SAFETY: libgit2 gives its last error of this thread or null.
    unsafe {
        raw::git_error_last()
            .as_ref()
            .filter(|error| !error.message.is_null())
            .map(|error| CStr::from_ptr(error.message).to_string_lossy().into_owned())
    }
}

extern "C" fn create_transport(
    out: *mut *mut raw::git_transport,
    owner: *mut raw::git_remote,
    config: *mut c_void,
) -> c_int {
    let mut definition = raw::git_smart_subtransport_definition {
        callback: Some(create_subtransport),
        // One `ssh` carries the whole conversation.
        rpc: 0,
        param: config,
    };
    // SAFETY: libgit2 gives a valid `out` and `owner`, and it reads
    // `definition` only during the call.
    unsafe { raw::git_transport_smart(out, owner, (&raw mut definition).cast()) }
}

extern "C" fn create_subtransport(
    out: *mut *mut raw::git_smart_subtransport,
    _owner: *mut raw::git_transport,
    config: *mut c_void,
) -> c_int {
    guard(|| {
        // SAFETY: `config` is the pointer that `register` leaked.
        let config = unsafe { &*config.cast::<Config>() };
        let subtransport = Box::new(Subtransport {
            raw: raw::git_smart_subtransport {
                action: Some(open_stream),
                close: Some(close_subtransport),
                free: Some(free_subtransport),
            },
            config,
            current: ptr::null_mut(),
            service: raw::GIT_SERVICE_UPLOADPACK,
        });
        // SAFETY: libgit2 gives a valid `out`. `free_subtransport` takes the box back.
        unsafe { *out = Box::into_raw(subtransport).cast() };
        Ok(())
    })
}

/// Starts `ssh` for the advertisement of a service, and gives back the same
/// stream for the service itself.
extern "C" fn open_stream(
    out: *mut *mut raw::git_smart_subtransport_stream,
    subtransport: *mut raw::git_smart_subtransport,
    url: *const c_char,
    service: raw::git_smart_service_t,
) -> c_int {
    guard(|| {
        // SAFETY: `subtransport` is the box of `create_subtransport`.
        let owner = unsafe { &mut *subtransport.cast::<Subtransport>() };
        let (program, next) = match service {
            raw::GIT_SERVICE_UPLOADPACK_LS if owner.current.is_null() => {
                ("git-upload-pack", raw::GIT_SERVICE_UPLOADPACK)
            }
            raw::GIT_SERVICE_RECEIVEPACK_LS if owner.current.is_null() => {
                ("git-receive-pack", raw::GIT_SERVICE_RECEIVEPACK)
            }
            raw::GIT_SERVICE_UPLOADPACK | raw::GIT_SERVICE_RECEIVEPACK
                if !owner.current.is_null() && service == owner.service =>
            {
                // SAFETY: libgit2 gives a valid `out`.
                unsafe { *out = owner.current.cast() };
                return Ok(());
            }
            _ => {
                return Err(Failure::Network("invalid transport state".to_owned()));
            }
        };
        // SAFETY: libgit2 gives a NUL-terminated `url`.
        let url = unsafe { CStr::from_ptr(url) }
            .to_str()
            .map_err(|_| Failure::Ssh("the remote URL is not UTF-8".to_owned()))?;
        let remote = Remote::parse(url).map_err(Failure::Ssh)?;
        let process = Process::spawn(
            owner.config,
            remote.arguments(owner.config, program),
            &remote,
        )?;
        let stream = Box::into_raw(Box::new(Stream {
            raw: raw::git_smart_subtransport_stream {
                subtransport,
                read: Some(read_stream),
                write: Some(write_stream),
                free: Some(free_stream),
            },
            process,
        }));
        owner.current = stream;
        owner.service = next;
        // SAFETY: libgit2 gives a valid `out`. `free_stream` takes the box back.
        unsafe { *out = stream.cast() };
        Ok(())
    })
}

extern "C" fn read_stream(
    stream: *mut raw::git_smart_subtransport_stream,
    buffer: *mut c_char,
    size: usize,
    read: *mut usize,
) -> c_int {
    guard(|| {
        // SAFETY: `stream` is the box of `open_stream`. libgit2 uses a
        // transport on one thread at a time.
        let stream = unsafe { &mut *stream.cast::<Stream>() };
        // SAFETY: libgit2 gives a valid `read`, and a buffer of `size` bytes
        // when `size` is not zero.
        unsafe {
            *read = if size == 0 {
                0
            } else {
                stream
                    .process
                    .read(slice::from_raw_parts_mut(buffer.cast::<u8>(), size))?
            };
        }
        Ok(())
    })
}

extern "C" fn write_stream(
    stream: *mut raw::git_smart_subtransport_stream,
    buffer: *const c_char,
    size: usize,
) -> c_int {
    guard(|| {
        // SAFETY: as in `read_stream`.
        let stream = unsafe { &mut *stream.cast::<Stream>() };
        if size == 0 {
            return Ok(());
        }
        // SAFETY: libgit2 gives a buffer of `size` bytes.
        stream
            .process
            .write(unsafe { slice::from_raw_parts(buffer.cast::<u8>(), size) })
    })
}

extern "C" fn free_stream(stream: *mut raw::git_smart_subtransport_stream) {
    // SAFETY: `stream` is the box of `open_stream`, and libgit2 frees it once,
    // before its subtransport.
    unsafe {
        let stream = Box::from_raw(stream.cast::<Stream>());
        let owner = &mut *stream.raw.subtransport.cast::<Subtransport>();
        if ptr::eq(owner.current, &raw const *stream) {
            owner.current = ptr::null_mut();
        }
        drop(stream);
    }
}

extern "C" fn close_subtransport(_subtransport: *mut raw::git_smart_subtransport) -> c_int {
    0
}

extern "C" fn free_subtransport(subtransport: *mut raw::git_smart_subtransport) {
    // SAFETY: `subtransport` is the box of `create_subtransport`, and libgit2
    // frees it once.
    drop(unsafe { Box::from_raw(subtransport.cast::<Subtransport>()) });
}

/// Runs a libgit2 callback: gives libgit2 the error, and keeps a panic inside Rust.
fn guard(run: impl FnOnce() -> Result<(), Failure>) -> c_int {
    let (code, class, message) = match panic::catch_unwind(AssertUnwindSafe(run)) {
        Ok(Ok(())) => return 0,
        Ok(Err(Failure::Auth(message))) => (raw::GIT_EAUTH, raw::GIT_ERROR_SSH, message),
        Ok(Err(Failure::Certificate(message))) => {
            (raw::GIT_ECERTIFICATE, raw::GIT_ERROR_SSH, message)
        }
        Ok(Err(Failure::Network(message))) => (raw::GIT_ERROR, raw::GIT_ERROR_NET, message),
        Ok(Err(Failure::Ssh(message))) => (raw::GIT_ERROR, raw::GIT_ERROR_SSH, message),
        Err(_) => (
            raw::GIT_ERROR,
            raw::GIT_ERROR_INVALID,
            "the SSH transport panicked".to_owned(),
        ),
    };
    let message = CString::new(message.replace('\0', "")).unwrap_or_default();
    // SAFETY: `message` is NUL-terminated, and libgit2 copies it.
    unsafe { raw::git_error_set_str(class as c_int, message.as_ptr()) };
    code
}
