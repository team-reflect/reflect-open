//! The libgit2 side: the registration, the smart subtransport and its streams.

use std::error::Error;
use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::fmt;
use std::io::{self, Read};
use std::mem::MaybeUninit;
use std::panic::{self, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::thread::{self, JoinHandle};
use std::{ptr, slice};

use libgit2_sys as raw;

use crate::session::{Failure, Options, Reader, Service, Session};

const SCHEMES: [&CStr; 2] = [c"http", c"https"];

/// The largest request body that a stream holds in memory. A larger body
/// goes out in chunks while libgit2 writes it, as `http.postBuffer` in Git.
const POST_BUFFER_BYTES: usize = 1024 * 1024;

/// The most chunks of a streamed body that wait for the sender.
const QUEUED_CHUNKS: usize = 8;

/// The body of a request with credentials, which tells the remote nothing.
/// It is the probe of `http.postBuffer` in Git.
const PROBE: &[u8] = b"0000";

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
    request: Body,
    response: Option<Reader>,
}

/// The request body that libgit2 writes.
enum Body {
    /// Sent whole on the first read.
    Buffered(Vec<u8>),
    /// Sent by `sender` while libgit2 writes into `writer`.
    Streamed(Sender),
}

/// A chunk of the body, or the error that cancels the request.
type Chunk = io::Result<Vec<u8>>;

struct Sender {
    /// Closed when the body is complete.
    writer: Option<SyncSender<Chunk>>,
    thread: Option<JoinHandle<Result<Reader, Failure>>>,
}

impl Sender {
    /// Starts `send` on a thread with a body that `write` fills.
    fn start(
        send: impl FnOnce(ChunkReader) -> Result<Reader, Failure> + Send + 'static,
    ) -> Result<Self, Failure> {
        let (writer, chunks) = mpsc::sync_channel(QUEUED_CHUNKS);
        let reader = ChunkReader {
            chunks,
            chunk: Vec::new(),
            position: 0,
        };
        let thread = thread::Builder::new()
            .name("git2-rustls sender".to_owned())
            .spawn(move || send(reader))?;
        Ok(Self {
            writer: Some(writer),
            thread: Some(thread),
        })
    }

    /// Closes the body and waits for the response.
    fn finish(&mut self) -> Result<Reader, Failure> {
        drop(self.writer.take());
        let thread = self
            .thread
            .take()
            .ok_or_else(|| Failure::Http("the request is already sent".to_owned()))?;
        thread
            .join()
            .unwrap_or_else(|_| Err(Failure::Http("the HTTP sender panicked".to_owned())))
    }

    fn write(&mut self, data: Vec<u8>) -> Result<(), Failure> {
        if data.is_empty() {
            return Ok(());
        }
        let sent = self
            .writer
            .as_ref()
            .is_some_and(|writer| writer.send(Ok(data)).is_ok());
        if sent {
            return Ok(());
        }
        // The sender stopped reading: its result tells why.
        Err(match self.finish() {
            Ok(_) => Failure::Network("the remote stopped reading the request".to_owned()),
            Err(failure) => failure,
        })
    }
}

impl Drop for Sender {
    /// Cancels an unfinished body, so the remote never sees it as complete.
    fn drop(&mut self) {
        if let Some(writer) = self.writer.take() {
            let _ = writer.send(Err(io::Error::other("the request was cancelled")));
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The body of a streamed request: the chunks of a `Sender`. It ends when the
/// `Sender` closes, and fails when the `Sender` cancels.
struct ChunkReader {
    chunks: Receiver<Chunk>,
    chunk: Vec<u8>,
    position: usize,
}

impl Read for ChunkReader {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        while self.position == self.chunk.len() {
            match self.chunks.recv() {
                Ok(chunk) => {
                    self.chunk = chunk?;
                    self.position = 0;
                }
                Err(_) => return Ok(0),
            }
        }
        let read = buffer.len().min(self.chunk.len() - self.position);
        buffer[..read].copy_from_slice(&self.chunk[self.position..self.position + read]);
        self.position += read;
        Ok(read)
    }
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

/// Sends the `http://` and `https://` remotes of libgit2 through `agent`.
///
/// The registration replaces the HTTP transport of libgit2 for the whole
/// process, and it lasts for the process.
///
/// # Errors
///
/// Fails when the transport is registered already, or when libgit2 holds
/// another registered transport for `http` or `https`.
///
/// # Safety
///
/// No other thread calls into libgit2, directly or through git2, during the
/// call.
pub unsafe fn register(agent: ureq::Agent) -> Result<(), RegisterError> {
    static REGISTERED: AtomicBool = AtomicBool::new(false);
    if REGISTERED.swap(true, Ordering::SeqCst) {
        return Err(RegisterError(
            "the transport is registered already".to_owned(),
        ));
    }
    raw::init();
    let agent = Box::into_raw(Box::new(agent));
    for (i, scheme) in SCHEMES.iter().enumerate() {
        // SAFETY: `scheme` is NUL-terminated, and the caller keeps other
        // threads out of libgit2.
        let code = unsafe {
            raw::git_transport_register(scheme.as_ptr(), Some(create_transport), agent.cast())
        };
        if code < 0 {
            // SAFETY: libgit2 gives its last error or null. No transport
            // holds `agent` after the unregistration.
            let reason = unsafe {
                let reason = raw::git_error_last()
                    .as_ref()
                    .filter(|error| !error.message.is_null())
                    .map(|error| CStr::from_ptr(error.message).to_string_lossy().into_owned());
                for registered in &SCHEMES[..i] {
                    raw::git_transport_unregister(registered.as_ptr());
                }
                drop(Box::from_raw(agent));
                reason
            };
            REGISTERED.store(false, Ordering::SeqCst);
            return Err(RegisterError(format!(
                "libgit2 refused the {} transport with the code {code}: {}",
                scheme.to_string_lossy(),
                reason.unwrap_or_default()
            )));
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
            .map_err(|_| Failure::Http("the remote URL is not UTF-8".to_owned()))?;
        let stream = Box::new(Stream {
            raw: raw::git_smart_subtransport_stream {
                subtransport,
                read: Some(read_stream),
                write: Some(write_stream),
                free: Some(free_stream),
            },
            url: url.to_owned(),
            service: read_service(service)?,
            request: Body::Buffered(Vec::new()),
            response: None,
        });
        // SAFETY: libgit2 gives a valid `out`. `free_stream` takes the box back.
        unsafe { *out = Box::into_raw(stream).cast() };
        Ok(())
    })
}

/// The first read sends the request with everything written so far, or
/// finishes the streamed request.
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
                let response =
                    match std::mem::replace(&mut stream.request, Body::Buffered(Vec::new())) {
                        Body::Buffered(request) => {
                            subtransport.send(&stream.url, stream.service, &request)?
                        }
                        Body::Streamed(mut sender) => sender.finish()?,
                    };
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
                response.read(buffer)?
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
        let (stream, subtransport) = unsafe {
            let stream = &mut *stream.cast::<Stream>();
            let subtransport = &mut *stream.raw.subtransport.cast::<Subtransport>();
            (stream, subtransport)
        };
        if stream.response.is_some() {
            return Err(Failure::Http("the request is already sent".to_owned()));
        }
        if size == 0 {
            return Ok(());
        }
        // SAFETY: libgit2 gives a buffer of `size` bytes.
        let data = unsafe { slice::from_raw_parts(buffer.cast::<u8>(), size) };
        match &mut stream.request {
            Body::Buffered(request) if request.len() + data.len() <= POST_BUFFER_BYTES => {
                request.extend_from_slice(data);
                Ok(())
            }
            Body::Buffered(request) => {
                let mut sender = subtransport.stream(&stream.url, stream.service)?;
                sender.write(std::mem::take(request))?;
                sender.write(data.to_vec())?;
                stream.request = Body::Streamed(sender);
                Ok(())
            }
            Body::Streamed(sender) => sender.write(data.to_vec()),
        }
    })
}

impl Subtransport {
    /// Sends `body` to `service` and returns the response body.
    fn send(&mut self, url: &str, service: Service, body: &[u8]) -> Result<Reader, Failure> {
        let connection = ConnectOptions::copy(self.owner)?;
        self.session.send(
            url,
            service,
            body,
            &connection.options(),
            &mut |url, username| connection.ask_credentials(url, username),
        )
    }

    /// Starts a request to `service` whose body libgit2 writes later. A probe
    /// request first follows the credential replays, which a streamed body
    /// cannot repeat.
    fn stream(&mut self, url: &str, service: Service) -> Result<Sender, Failure> {
        let mut probe = self.send(url, service, PROBE)?;
        io::copy(&mut probe, &mut io::sink())?;
        let connection = ConnectOptions::copy(self.owner)?;
        let request = self.session.stream(service, &connection.options())?;
        Sender::start(move |body| request.send(body))
    }
}

extern "C" fn free_stream(stream: *mut raw::git_smart_subtransport_stream) {
    // SAFETY: `stream` is the box of `open_stream`, and libgit2 frees it once.
    drop(unsafe { Box::from_raw(stream.cast::<Stream>()) });
}

extern "C" fn close_subtransport(subtransport: *mut raw::git_smart_subtransport) -> c_int {
    // SAFETY: `subtransport` is the box of `create_subtransport`.
    unsafe { (*subtransport.cast::<Subtransport>()).session.reset() };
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
    fn ask_credentials(
        &self,
        url: &str,
        username: Option<&str>,
    ) -> Result<(String, String), Failure> {
        let no_callback =
            || Failure::Auth("authentication required but no callback set".to_owned());
        let callback = self.0.callbacks.credentials.ok_or_else(no_callback)?;
        let url = to_c_string(url);
        let username = username.map(to_c_string);
        let mut credential = ptr::null_mut();
        let code = callback(
            &mut credential,
            url.as_ptr(),
            username
                .as_ref()
                .map_or(ptr::null(), |username| username.as_ptr()),
            raw::GIT_CREDTYPE_USERPASS_PLAINTEXT,
            self.0.callbacks.payload,
        );
        if code == raw::GIT_PASSTHROUGH {
            return Err(no_callback());
        }
        if code < 0 {
            return Err(Failure::Reported(code));
        }
        if credential.is_null() {
            return Err(Failure::Auth(
                "the credentials callback gave no credential".to_owned(),
            ));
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
            userpass.ok_or_else(|| {
                Failure::Auth("the credential is not a username and a password".to_owned())
            })
        }
    }
}

impl Drop for ConnectOptions {
    fn drop(&mut self) {
        // SAFETY: libgit2 filled the options in `copy`.
        unsafe { git_remote_connect_options_dispose(&mut self.0) };
    }
}

fn read_service(service: raw::git_smart_service_t) -> Result<Service, Failure> {
    match service {
        raw::GIT_SERVICE_UPLOADPACK_LS => Ok(Service::UploadPackLs),
        raw::GIT_SERVICE_UPLOADPACK => Ok(Service::UploadPack),
        raw::GIT_SERVICE_RECEIVEPACK_LS => Ok(Service::ReceivePackLs),
        raw::GIT_SERVICE_RECEIVEPACK => Ok(Service::ReceivePack),
        other => Err(Failure::Http(format!("unknown smart service {other}"))),
    }
}

/// `text` without its NUL characters, for libgit2.
fn to_c_string(text: &str) -> CString {
    CString::new(text.replace('\0', "")).unwrap_or_default()
}

/// Runs a libgit2 callback: gives libgit2 the error, and keeps a panic inside Rust.
fn guard(run: impl FnOnce() -> Result<(), Failure>) -> c_int {
    let (code, class, message) = match panic::catch_unwind(AssertUnwindSafe(run)) {
        Ok(Ok(())) => return 0,
        Ok(Err(Failure::Reported(code))) => return code,
        Ok(Err(Failure::Http(message))) => (raw::GIT_ERROR, raw::GIT_ERROR_HTTP, message),
        Ok(Err(Failure::Auth(message))) => (raw::GIT_EAUTH, raw::GIT_ERROR_HTTP, message),
        Ok(Err(Failure::Network(message))) => (raw::GIT_ERROR, raw::GIT_ERROR_NET, message),
        Ok(Err(Failure::Certificate(message))) => {
            (raw::GIT_ECERTIFICATE, raw::GIT_ERROR_SSL, message)
        }
        Ok(Err(Failure::Tls(message))) => (raw::GIT_ERROR, raw::GIT_ERROR_SSL, message),
        Err(_) => (
            raw::GIT_ERROR,
            raw::GIT_ERROR_INVALID,
            "the HTTP transport panicked".to_owned(),
        ),
    };
    let message = to_c_string(&message);
    // SAFETY: `message` is NUL-terminated, and libgit2 copies it.
    unsafe { raw::git_error_set_str(class as c_int, message.as_ptr()) };
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Starts a sender whose request reads the whole body and reports
    /// whether the body ended with an error.
    fn start() -> (Sender, mpsc::Receiver<bool>) {
        let (result, outcome) = mpsc::channel();
        let sender = Sender::start(move |mut body| {
            result
                .send(io::copy(&mut body, &mut io::sink()).is_err())
                .unwrap();
            Err(Failure::Http(String::new()))
        })
        .ok()
        .unwrap();
        (sender, outcome)
    }

    #[test]
    fn cancels_an_unfinished_body() {
        let (mut sender, outcome) = start();
        assert!(sender.write(PROBE.to_vec()).is_ok());

        drop(sender);

        assert!(outcome.recv().unwrap());
    }

    #[test]
    fn ends_a_finished_body() {
        let (mut sender, outcome) = start();
        assert!(sender.write(PROBE.to_vec()).is_ok());

        assert!(sender.finish().is_err());

        assert!(!outcome.recv().unwrap());
    }
}
