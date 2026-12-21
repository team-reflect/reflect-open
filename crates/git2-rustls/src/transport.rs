//! The libgit2 side: the registration, the smart subtransport and its streams.

use std::io::{self, Read};
use std::mem;
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};

use git2::Error;
use git2::transport::{
    self, Service, SmartSubtransport, SmartSubtransportStreamWithContext, Transport,
    TransportContext,
};

use crate::session::{Reader, Session, http_error, io_error, network_error};

/// The largest request body that a stream holds in memory. A larger body
/// goes out in chunks while libgit2 writes it, as `http.postBuffer` in Git.
const POST_BUFFER_BYTES: usize = 1024 * 1024;

/// The most chunks of a streamed body that wait for the sender.
const QUEUED_CHUNKS: usize = 8;

/// The body of a request with credentials, which tells the remote nothing.
/// It is the probe of `http.postBuffer` in Git.
const PROBE: &[u8] = b"0000";

/// Sends the `http://` and `https://` remotes of libgit2 through `agent`.
///
/// The registration replaces the HTTP transport of libgit2 for the whole
/// process, and it lasts for the process.
///
/// # Errors
///
/// Fails when libgit2 holds a registered transport for `http` or `https`
/// already.
///
/// # Safety
///
/// No other thread calls into libgit2, directly or through git2, during the
/// call.
pub unsafe fn register(agent: ureq::Agent) -> Result<(), Error> {
    for scheme in ["http", "https"] {
        let agent = agent.clone();
        // SAFETY: the caller keeps other threads out of libgit2.
        unsafe {
            transport::register(scheme, move |remote| {
                let session = Arc::new(Mutex::new(Session::new(agent.clone())));
                Transport::smart_rpc_with_context(remote, Subtransport { session })
            })?;
        }
    }
    Ok(())
}

struct Subtransport {
    session: Arc<Mutex<Session>>,
}

impl SmartSubtransport<Stream> for Subtransport {
    fn action(&self, url: &str, service: Service) -> Result<Stream, Error> {
        Ok(Stream {
            session: Arc::clone(&self.session),
            url: url.to_owned(),
            service,
            request: Body::Buffered(Vec::new()),
            response: None,
        })
    }

    fn close(&self) -> Result<(), Error> {
        lock(&self.session).reset();
        Ok(())
    }
}

/// One request and its response.
struct Stream {
    session: Arc<Mutex<Session>>,
    url: String,
    service: Service,
    request: Body,
    response: Option<Reader>,
}

/// The request body that libgit2 writes.
enum Body {
    /// Sent whole on the first read.
    Buffered(Vec<u8>),
    /// Sent by `Sender` while libgit2 writes.
    Streamed(Sender),
}

impl SmartSubtransportStreamWithContext for Stream {
    /// The first read sends the request with everything written so far, or
    /// finishes the streamed request.
    fn read_with_context(
        &mut self,
        buffer: &mut [u8],
        context: &mut TransportContext<'_>,
    ) -> io::Result<usize> {
        let response = match &mut self.response {
            Some(response) => response,
            None => {
                let response = self.finish(context).map_err(io::Error::other)?;
                self.response.insert(response)
            }
        };
        response
            .read(buffer)
            .map_err(|error| io::Error::other(io_error(error)))
    }

    fn write_all_with_context(
        &mut self,
        data: &[u8],
        context: &mut TransportContext<'_>,
    ) -> io::Result<()> {
        self.write(data, context).map_err(io::Error::other)
    }
}

impl Stream {
    fn finish(&mut self, context: &mut TransportContext<'_>) -> Result<Reader, Error> {
        match mem::replace(&mut self.request, Body::Buffered(Vec::new())) {
            Body::Buffered(request) => {
                lock(&self.session).send(&self.url, self.service, &request, context)
            }
            Body::Streamed(mut sender) => sender.finish(),
        }
    }

    fn write(&mut self, data: &[u8], context: &mut TransportContext<'_>) -> Result<(), Error> {
        if self.response.is_some() {
            return Err(http_error("the request is already sent"));
        }
        match &mut self.request {
            Body::Buffered(request) if request.len() + data.len() <= POST_BUFFER_BYTES => {
                request.extend_from_slice(data);
                Ok(())
            }
            Body::Buffered(request) => {
                let request = mem::take(request);
                let mut sender = self.start_sender(context)?;
                sender.write(request)?;
                sender.write(data.to_vec())?;
                self.request = Body::Streamed(sender);
                Ok(())
            }
            Body::Streamed(sender) => sender.write(data.to_vec()),
        }
    }

    /// Starts a request whose body libgit2 writes later. A probe request
    /// first follows the credential replays, which a streamed body cannot
    /// repeat.
    fn start_sender(&self, context: &mut TransportContext<'_>) -> Result<Sender, Error> {
        let mut session = lock(&self.session);
        let mut probe = session.send(&self.url, self.service, PROBE, context)?;
        io::copy(&mut probe, &mut io::sink()).map_err(io_error)?;
        let request = session.stream(self.service)?;
        Sender::start(move |body| request.send(body))
    }
}

/// A chunk of the body, or the error that cancels the request.
type Chunk = io::Result<Vec<u8>>;

struct Sender {
    /// Closed when the body is complete.
    writer: Option<SyncSender<Chunk>>,
    thread: Option<JoinHandle<Result<Reader, Error>>>,
}

impl Sender {
    /// Starts `send` on a thread with a body that `write` fills.
    fn start(
        send: impl FnOnce(ChunkReader) -> Result<Reader, Error> + Send + 'static,
    ) -> Result<Self, Error> {
        let (writer, chunks) = mpsc::sync_channel(QUEUED_CHUNKS);
        let reader = ChunkReader {
            chunks,
            chunk: Vec::new(),
            position: 0,
        };
        let thread = thread::Builder::new()
            .name("git2-rustls sender".to_owned())
            .spawn(move || send(reader))
            .map_err(io_error)?;
        Ok(Self {
            writer: Some(writer),
            thread: Some(thread),
        })
    }

    /// Closes the body and waits for the response.
    fn finish(&mut self) -> Result<Reader, Error> {
        drop(self.writer.take());
        let thread = self
            .thread
            .take()
            .ok_or_else(|| http_error("the request is already sent"))?;
        thread
            .join()
            .unwrap_or_else(|_| Err(http_error("the HTTP sender panicked")))
    }

    fn write(&mut self, data: Vec<u8>) -> Result<(), Error> {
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
        self.finish()?;
        Err(network_error("the remote stopped reading the request"))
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

fn lock(session: &Mutex<Session>) -> MutexGuard<'_, Session> {
    session.lock().unwrap_or_else(PoisonError::into_inner)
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
            Err(http_error(""))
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
