//! Tests the S3-compatible adapter logic, not authenticated HTTP.
use atto_durable_checkpoint_poc::{
    digest, remote::{Pending, RemoteChunks, RemoteError, Request},
    s3::{ConditionalTransport, Create, S3Chunks},
};
use std::{future::Future, sync::{Arc, Mutex, atomic::AtomicBool},
    task::{Context, Poll, Wake, Waker}, time::{Duration, Instant}};

struct Transport {
    create_result: Mutex<Option<Result<Create, RemoteError>>>,
    body: Result<Vec<u8>, RemoteError>,
    calls: Mutex<Vec<String>>,
}
impl ConditionalTransport for Transport {
    fn create<'a>(&'a self, key: &'a str, _bytes: &'a [u8], req: Request<'a>)
        -> Pending<'a, Create>
    {
        Box::pin(async move {
            req.check()?;
            self.calls.lock().unwrap().push(format!("create:{key}"));
            self.create_result.lock().unwrap().take().expect("unexpected create")
        })
    }
    fn read<'a>(&'a self, key: &'a str, _max: usize, req: Request<'a>)
        -> Pending<'a, Vec<u8>>
    {
        Box::pin(async move {
            req.check()?;
            self.calls.lock().unwrap().push(format!("read:{key}"));
            // Deliberately untrusted transport: may return an oversized body.
            match &self.body {
                Ok(b) => Ok(b.clone()),
                Err(RemoteError::NotFound) => Err(RemoteError::NotFound),
                _ => Err(RemoteError::Integrity),
            }
        })
    }
}
struct Noop;
impl Wake for Noop { fn wake(self: Arc<Self>) {} }
fn run<F: Future>(f: F) -> F::Output {
    let mut f = Box::pin(f);
    let w = Waker::from(Arc::new(Noop));
    match f.as_mut().poll(&mut Context::from_waker(&w)) {
        Poll::Ready(result) => result,
        Poll::Pending => panic!("mock transport suspended"),
    }
}
fn adapter(create: Result<Create, RemoteError>, body: Result<Vec<u8>, RemoteError>) -> S3Chunks<Transport> {
    S3Chunks { transport: Transport {
        create_result: Mutex::new(Some(create)),
        body,
        calls: Mutex::new(Vec::new()),
    }}
}
fn request(c: &AtomicBool) -> Request<'_> {
    Request { deadline: Instant::now() + Duration::from_secs(30), cancelled: c }
}
#[test]
fn create_and_reuse_identical_chunk() {
    let c = AtomicBool::new(false);
    let id = digest(b"state");
    let created = adapter(Ok(Create::Created), Err(RemoteError::NotFound));
    assert_eq!(run(created.put(b"state", request(&c))), Ok(id.clone()));
    assert_eq!(*created.transport.calls.lock().unwrap(), vec![format!("create:chunks/{id}")]);
    let existing = adapter(Ok(Create::Exists), Ok(b"state".to_vec()));
    assert_eq!(run(existing.put(b"state", request(&c))), Ok(id.clone()));
    assert_eq!(*existing.transport.calls.lock().unwrap(),
        vec![format!("create:chunks/{id}"), format!("read:chunks/{id}")]);
}
#[test]
fn conflicting_existing_bytes_and_ambiguous_upload() {
    let c = AtomicBool::new(false);
    let existing = adapter(Ok(Create::Exists), Ok(b"other".to_vec()));
    assert_eq!(run(existing.put(b"state", request(&c))), Err(RemoteError::Integrity));
    let unknown = adapter(Err(RemoteError::UnknownCommit), Err(RemoteError::NotFound));
    assert_eq!(run(unknown.put(b"state", request(&c))), Err(RemoteError::UnknownCommit));
    assert_eq!(unknown.transport.calls.lock().unwrap().len(), 1);
}
#[test]
fn read_integrity_size_missing_and_key_validation() {
    let c = AtomicBool::new(false);
    let id = digest(b"state");
    let good = adapter(Ok(Create::Created), Ok(b"state".to_vec()));
    assert_eq!(run(good.get(&id, 5, request(&c))), Ok(b"state".to_vec()));
    assert_eq!(run(good.get(&id, 4, request(&c))), Err(RemoteError::Integrity));
    let corrupt = adapter(Ok(Create::Created), Ok(b"other".to_vec()));
    assert_eq!(run(corrupt.get(&id, 5, request(&c))), Err(RemoteError::Integrity));
    let missing = adapter(Ok(Create::Created), Err(RemoteError::NotFound));
    assert_eq!(run(missing.get(&id, 5, request(&c))), Err(RemoteError::NotFound));
    let invalid = adapter(Ok(Create::Created), Ok(Vec::new()));
    assert_eq!(run(invalid.get("../head", 5, request(&c))), Err(RemoteError::Integrity));
    assert!(invalid.transport.calls.lock().unwrap().is_empty());
}
