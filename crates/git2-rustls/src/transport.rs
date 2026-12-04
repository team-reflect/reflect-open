//! The libgit2 side: the registration, the smart subtransport and its streams.

use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::io::Read;
use std::mem::MaybeUninit;
use std::panic::{self, AssertUnwindSafe};
use std::sync::OnceLock;
use std::{ptr, slice};

use libgit2_sys as raw;

use crate::session::{Failure, Options, Service, Session, redact};

// In `git2/sys/transport.h` and `git2/sys/remote.h`. `libgit2-sys` does not
// declare them.
unsafe extern "C" {
    fn git_transport_remote_connect_options(
        out: *mut raw::git_remote_connect_options,
        transport: *mut raw::git_transport,
    ) -> c_int;

    fn git_remote_connect_options_dispose(options: *mut raw::git_remote_connect_options);
}

/// `git_credential_userpass_plaintext` in `git2/sys/credential.h`.
#[repr(C)]
struct UserpassCredential {
    parent: raw::git_cred,
    username: *mut c_char,
    password: *mut c_char,
}

/// libgit2 holds a pointer to `raw`, so `raw` is the first field.
#[repr(C)]
struct Subtransport {
    raw: raw::git_smart_subtransport,
    owner: *mut raw::git_transport,
    session: Session,
}

/// One request and its response. libgit2 holds a pointer to `raw`, so `raw`
/// is the first field.
#[repr(C)]
struct Stream {
    raw: raw::git_smart_subtransport_stream,
    url: String,
    service: Service,
    request: Vec<u8>,
    response: Option<Box<dyn Read + Send>>,
}

/// Sends the `http://` and `https://` remotes of libgit2 through `agent`.
///
/// The registration lasts for the process. A second call keeps the first
/// agent and returns the first result.
///
/// # Safety
///
/// No other thread uses libgit2 during the call.
pub unsafe fn register(agent: ureq::Agent) -> Result<(), git2::Error> {
    static REGISTRATION: OnceLock<Result<(), String>> = OnceLock::new();
    REGISTRATION
        .get_or_init(|| {
            raw::init();
            let agent = Box::into_raw(Box::new(agent));
            for scheme in [c"http", c"https"] {
                // SAFETY: `scheme` is NUL-terminated, and the caller keeps
                // other threads out of libgit2.
                let code = unsafe {
                    raw::git_transport_register(
                        scheme.as_ptr(),
                        Some(create_transport),
                        agent.cast(),
                    )
                };
                if code < 0 {
                    let scheme = scheme.to_string_lossy();
                    return Err(format!(
                        "libgit2 refused the {scheme} transport with the code {code}"
                    ));
                }
            }
            Ok(())
        })
        .as_ref()
        .map_err(|message| git2::Error::from_str(message))
        .copied()
}

extern "C" fn create_transport(
    out: *mut *mut raw::git_transport,
    owner: *mut raw::git_remote,
    agent: *mut c_void,
) -> c_int {
    let mut definition = raw::git_smart_subtransport_definition {
        callback: Some(create_subtransport),
        rpc: 1,
        param: agent,
    };
    // SAFETY: libgit2 gives a valid `out` and `owner`, and it reads
    // `definition` only during the call.
    unsafe { raw::git_transport_smart(out, owner, (&raw mut definition).cast()) }
}

extern "C" fn create_subtransport(
    out: *mut *mut raw::git_smart_subtransport,
    owner: *mut raw::git_transport,
    agent: *mut c_void,
) -> c_int {
    guard(|| {
        // SAFETY: `agent` is the pointer that `register` leaked.
        let agent = unsafe { &*agent.cast::<ureq::Agent>() };
        let subtransport = Box::new(Subtransport {
            raw: raw::git_smart_subtransport {
                action: Some(open_stream),
                close: Some(close_subtransport),
                free: Some(free_subtransport),
            },
            owner,
            session: Session::new(agent.clone()),
        });
        // SAFETY: libgit2 gives a valid `out`. `free_subtransport` takes the box back.
        unsafe { *out = Box::into_raw(subtransport).cast() };
        Ok(())
    })
}

extern "C" fn open_stream(
    out: *mut *mut raw::git_smart_subtransport_stream,
    subtransport: *mut raw::git_smart_subtransport,
    url: *const c_char,
    service: raw::git_smart_service_t,
) -> c_int {
    guard(|| {
        // SAFETY: libgit2 gives a NUL-terminated `url`.
        let url = unsafe { CStr::from_ptr(url) }
            .to_str()
            .map_err(|_| Failure::http("the remote URL is not UTF-8"))?;
        let stream = Box::new(Stream {
            raw: raw::git_smart_subtransport_stream {
                subtransport,
                read: Some(read_stream),
                write: Some(write_stream),
                free: Some(free_stream),
            },
            url: url.to_owned(),
            service: Service::from_raw(service)?,
            request: Vec::new(),
            response: None,
        });
        // SAFETY: libgit2 gives a valid `out`. `free_stream` takes the box back.
        unsafe { *out = Box::into_raw(stream).cast() };
        Ok(())
    })
}

/// The first read sends the request with everything written so far.
extern "C" fn read_stream(
    stream: *mut raw::git_smart_subtransport_stream,
    buffer: *mut c_char,
    size: usize,
    read: *mut usize,
) -> c_int {
    guard(|| {
        // SAFETY: `stream` is the box of `open_stream`, and libgit2 frees a
        // stream before its subtransport. libgit2 uses a transport on one
        // thread at a time.
        let (stream, subtransport) = unsafe {
            let stream = &mut *stream.cast::<Stream>();
            let subtransport = &mut *stream.raw.subtransport.cast::<Subtransport>();
            (stream, subtransport)
        };
        let response = match &mut stream.response {
            Some(response) => response,
            None => {
                let connection = ConnectOptions::copy(subtransport.owner)?;
                let response = subtransport.session.send(
                    &stream.url,
                    stream.service,
                    &stream.request,
                    &connection.options(),
                    &mut |url| connection.ask_credentials(url),
                )?;
                stream.request = Vec::new();
                stream.response.insert(response)
            }
        };
        // SAFETY: libgit2 gives a valid `read`, and a buffer of `size` bytes
        // when `size` is not zero.
        unsafe {
            *read = if size == 0 {
                0
            } else {
                let buffer = slice::from_raw_parts_mut(buffer.cast::<u8>(), size);
                response.read(buffer).map_err(Failure::network)?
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
        // SAFETY: `stream` is the box of `open_stream`.
        let stream = unsafe { &mut *stream.cast::<Stream>() };
        if stream.response.is_some() {
            return Err(Failure::http("the request is already sent"));
        }
        if size > 0 {
            // SAFETY: libgit2 gives a buffer of `size` bytes.
            let buffer = unsafe { slice::from_raw_parts(buffer.cast::<u8>(), size) };
            stream.request.extend_from_slice(buffer);
        }
        Ok(())
    })
}

extern "C" fn free_stream(stream: *mut raw::git_smart_subtransport_stream) {
    // SAFETY: `stream` is the box of `open_stream`, and libgit2 frees it once.
    drop(unsafe { Box::from_raw(stream.cast::<Stream>()) });
}

extern "C" fn close_subtransport(subtransport: *mut raw::git_smart_subtransport) -> c_int {
    // SAFETY: `subtransport` is the box of `create_subtransport`.
    unsafe { (*subtransport.cast::<Subtransport>()).session.close() };
    0
}

extern "C" fn free_subtransport(subtransport: *mut raw::git_smart_subtransport) {
    // SAFETY: `subtransport` is the box of `create_subtransport`, and libgit2
    // frees it once.
    drop(unsafe { Box::from_raw(subtransport.cast::<Subtransport>()) });
}

/// A copy of the options that the owner of the remote gave for this connection.
struct ConnectOptions(raw::git_remote_connect_options);

impl ConnectOptions {
    fn copy(owner: *mut raw::git_transport) -> Result<Self, Failure> {
        let mut options = MaybeUninit::zeroed();
        // SAFETY: `owner` is the smart transport that libgit2 gave to
        // `create_subtransport`, and it outlives the subtransport. All-zero
        // bytes are valid options, and libgit2 fills them.
        unsafe {
            let code = git_transport_remote_connect_options(options.as_mut_ptr(), owner);
            if code < 0 {
                return Err(Failure::Reported(code));
            }
            Ok(Self(options.assume_init()))
        }
    }

    fn options(&self) -> Options {
        let headers = &self.0.custom_headers;
        let headers = (0..headers.count)
            // SAFETY: libgit2 gives `count` NUL-terminated strings.
            .map(|i| unsafe { CStr::from_ptr(*headers.strings.add(i)) })
            .map(|header| header.to_string_lossy().into_owned())
            .collect();
        Options {
            follows_offsite: self.0.follow_redirects != raw::GIT_REMOTE_REDIRECT_NONE,
            headers,
        }
    }

    /// Asks the `credentials` callback for a username and a password for `url`.
    fn ask_credentials(&self, url: &str) -> Result<(String, String), Failure> {
        let Some(callback) = self.0.callbacks.credentials else {
            return Err(Failure::auth("authentication required but no callback set"));
        };
        let url = CString::new(redact(url)).map_err(|error| Failure::http(error.to_string()))?;
        let mut credential = ptr::null_mut();
        let code = callback(
            &mut credential,
            url.as_ptr(),
            ptr::null(),
            raw::GIT_CREDTYPE_USERPASS_PLAINTEXT,
            self.0.callbacks.payload,
        );
        if code == raw::GIT_PASSTHROUGH {
            return Err(Failure::auth("authentication required but no callback set"));
        }
        if code < 0 {
            return Err(Failure::Reported(code));
        }
        if credential.is_null() {
            return Err(Failure::auth("the credentials callback gave no credential"));
        }
        // SAFETY: the callback gave a valid credential, and a credential of
        // the plaintext type has the layout of `UserpassCredential`.
        unsafe {
            let userpass =
                ((*credential).credtype == raw::GIT_CREDTYPE_USERPASS_PLAINTEXT).then(|| {
                    let userpass = credential.cast::<UserpassCredential>();
                    let username = CStr::from_ptr((*userpass).username)
                        .to_string_lossy()
                        .into_owned();
                    let password = CStr::from_ptr((*userpass).password)
                        .to_string_lossy()
                        .into_owned();
                    (username, password)
                });
            if let Some(free) = (*credential).free {
                free(credential);
            }
            userpass.ok_or_else(|| Failure::auth("the credential is not a username and a password"))
        }
    }
}

impl Drop for ConnectOptions {
    fn drop(&mut self) {
        // SAFETY: libgit2 filled the options in `copy`.
        unsafe { git_remote_connect_options_dispose(&mut self.0) };
    }
}

/// Runs a libgit2 callback: gives libgit2 the error, and keeps a panic inside Rust.
fn guard(run: impl FnOnce() -> Result<(), Failure>) -> c_int {
    let failure = match panic::catch_unwind(AssertUnwindSafe(run)) {
        Ok(Ok(())) => return 0,
        Ok(Err(failure)) => failure,
        Err(_) => Failure::network("the HTTP transport panicked"),
    };
    match failure {
        Failure::Reported(code) => code,
        Failure::New {
            code,
            class,
            message,
        } => {
            let message = CString::new(message.replace('\0', "")).unwrap_or_default();
            // SAFETY: `message` is NUL-terminated, and libgit2 copies it.
            unsafe { raw::git_error_set_str(class as c_int, message.as_ptr()) };
            code
        }
    }
}
