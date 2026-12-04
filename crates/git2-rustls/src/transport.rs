//! The libgit2 side: the registration, the smart subtransport and its streams.

use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::io::Read;
use std::panic::{self, AssertUnwindSafe};
use std::{ptr, slice};

use libgit2_sys as raw;

use crate::session::{Failure, Service, Session};

unsafe extern "C" {
    // In `git2/sys/transport.h`. `libgit2-sys` does not declare it.
    fn git_transport_smart_credentials(
        out: *mut *mut raw::git_cred,
        transport: *mut raw::git_transport,
        user: *const c_char,
        methods: c_int,
    ) -> c_int;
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
    response: Option<Box<dyn Read>>,
}

/// Sends the `http://` and `https://` remotes of libgit2 through `agent`.
///
/// # Safety
///
/// No other thread uses libgit2 during the call. Call it once, before the
/// first Git operation of the process.
pub unsafe fn register(agent: ureq::Agent) -> Result<(), git2::Error> {
    raw::init();
    // The registration lasts for the process, so the agent does too.
    let agent = Box::into_raw(Box::new(agent));
    for scheme in [c"http", c"https"] {
        // SAFETY: `scheme` is NUL-terminated, and the caller keeps other
        // threads out of libgit2.
        let code = unsafe {
            raw::git_transport_register(scheme.as_ptr(), Some(create_transport), agent.cast())
        };
        if code < 0 {
            return Err(git2::Error::last_error(code));
        }
    }
    Ok(())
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
            .map_err(Failure::network)?;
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
                let owner = subtransport.owner;
                let response = subtransport.session.send(
                    &stream.url,
                    stream.service,
                    &stream.request,
                    &mut || ask_credentials(owner),
                )?;
                stream.response.insert(response)
            }
        };
        // SAFETY: libgit2 gives a buffer of `size` bytes and a valid `read`.
        unsafe {
            let buffer = slice::from_raw_parts_mut(buffer.cast::<u8>(), size);
            *read = response.read(buffer).map_err(Failure::network)?;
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
        // SAFETY: `stream` is the box of `open_stream`, and libgit2 gives a
        // buffer of `size` bytes.
        unsafe {
            let stream = &mut *stream.cast::<Stream>();
            stream
                .request
                .extend_from_slice(slice::from_raw_parts(buffer.cast::<u8>(), size));
        }
        Ok(())
    })
}

extern "C" fn free_stream(stream: *mut raw::git_smart_subtransport_stream) {
    // SAFETY: `stream` is the box of `open_stream`, and libgit2 frees it once.
    drop(unsafe { Box::from_raw(stream.cast::<Stream>()) });
}

extern "C" fn close_subtransport(_subtransport: *mut raw::git_smart_subtransport) -> c_int {
    0
}

extern "C" fn free_subtransport(subtransport: *mut raw::git_smart_subtransport) {
    // SAFETY: `subtransport` is the box of `create_subtransport`, and libgit2
    // frees it once.
    drop(unsafe { Box::from_raw(subtransport.cast::<Subtransport>()) });
}

/// Asks the `credentials` callback of the remote for a username and a password.
fn ask_credentials(owner: *mut raw::git_transport) -> Result<(String, String), Failure> {
    let mut credential = ptr::null_mut();
    // SAFETY: `owner` is the smart transport that libgit2 gave to
    // `create_subtransport`, and it outlives the subtransport.
    let code = unsafe {
        git_transport_smart_credentials(
            &mut credential,
            owner,
            ptr::null(),
            raw::GIT_CREDTYPE_USERPASS_PLAINTEXT as c_int,
        )
    };
    if code == raw::GIT_PASSTHROUGH {
        return Err(Failure::auth("authentication required but no callback set"));
    }
    if code < 0 {
        return Err(Failure::Reported(code));
    }
    if credential.is_null() {
        return Err(Failure::auth("the credentials callback gave no credential"));
    }
    // SAFETY: the callback gave a valid credential, and a credential of the
    // plaintext type has the layout of `UserpassCredential`.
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
