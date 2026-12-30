//! Contract tests for linearizable conditional manifest storage.
//! This in-memory transport does not prove cloud consistency or actor fencing.
use atto_durable_checkpoint_poc::{
    remote::{Pending, RemoteError, Request},
    remote_manifest::{publish, Head, ManifestTransport, Version},
};
use std::{
    future::Future,
    sync::{atomic::AtomicBool, Arc, Barrier, Mutex},
    task::{Context, Poll, Wake, Waker},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Default)]
enum Fault {
    #[default]
    None,
    LostBeforeCommit,
    LostAfterCommit,
    LostThenSuperseded,
}

#[derive(Default)]
struct State {
    head: Option<Head>,
    sequence: u64,
    writes: usize,
    fault: Fault,
}

#[derive(Default)]
struct Backend(Mutex<State>);

impl State {
    fn commit(&mut self, bytes: &[u8]) -> Version {
        self.sequence += 1;
        let version = Version(self.sequence.to_string());
        self.head = Some(Head { version: version.clone(), bytes: bytes.to_vec() });
        version
    }
}

impl ManifestTransport for Backend {
    fn read<'a>(&'a self, _key: &'a str, max: usize, req: Request<'a>)
        -> Pending<'a, Option<Head>>
    {
        Box::pin(async move {
            req.check()?;
            let s = self.0.lock().unwrap();
            if s.head.as_ref().is_some_and(|h| h.bytes.len() > max) {
                return Err(RemoteError::Integrity);
            }
            Ok(s.head.clone())
        })
    }

    fn replace<'a>(&'a self, _key: &'a str, expected: Option<&'a Version>,
        bytes: &'a [u8], req: Request<'a>) -> Pending<'a, Version>
    {
        Box::pin(async move {
            req.check()?;
            let mut s = self.0.lock().unwrap();
            s.writes += 1;
            if s.head.as_ref().map(|h| &h.version) != expected {
                return Err(RemoteError::Conflict);
            }
            let fault = std::mem::take(&mut s.fault);
            if matches!(fault, Fault::LostBeforeCommit) {
                return Err(RemoteError::UnknownCommit);
            }
            let version = s.commit(bytes);
            match fault {
                Fault::LostAfterCommit => Err(RemoteError::UnknownCommit),
                Fault::LostThenSuperseded => {
                    s.commit(b"op-C");
                    Err(RemoteError::UnknownCommit)
                }
                _ => Ok(version),
            }
        })
    }
}

struct Noop;
impl Wake for Noop { fn wake(self: Arc<Self>) {} }

fn run<F: Future>(future: F) -> F::Output {
    let mut f = Box::pin(future);
    let w = Waker::from(Arc::new(Noop));
    match f.as_mut().poll(&mut Context::from_waker(&w)) {
        Poll::Ready(x) => x,
        Poll::Pending => panic!("immediate test transport unexpectedly suspended"),
    }
}

fn request(cancelled: &AtomicBool) -> Request<'_> {
    Request { deadline: Instant::now() + Duration::from_secs(30), cancelled }
}

#[test]
fn two_concurrent_publishers_only_one_wins() {
    let t = Backend::default();
    let c = AtomicBool::new(false);
    let req = request(&c);
    let v = run(publish(&t, "head", None, b"op-initial", &req)).unwrap();
    let gate = Barrier::new(2);
    let (left, right) = std::thread::scope(|scope| {
        let left = scope.spawn(|| {
            gate.wait();
            run(publish(&t, "head", Some(&v), b"op-A", &req))
        });
        let right = scope.spawn(|| {
            gate.wait();
            run(publish(&t, "head", Some(&v), b"op-B", &req))
        });
        (left.join().unwrap(), right.join().unwrap())
    });
    assert_ne!(left.is_ok(), right.is_ok());
    let winner = if left.is_ok() { left.unwrap() } else { right.unwrap() };
    let s = t.0.lock().unwrap();
    assert_eq!(s.head.as_ref().unwrap().version, winner);
    assert_eq!(s.sequence, 2);
    assert_eq!(s.writes, 3);
}

#[test]
fn reconcile_success_without_second_write() {
    let t = Backend::default();
    t.0.lock().unwrap().fault = Fault::LostAfterCommit;
    let c = AtomicBool::new(false);
    let v = run(publish(&t, "head", None, b"op-A", &request(&c))).unwrap();
    let s = t.0.lock().unwrap();
    assert_eq!(s.head.as_ref().unwrap().version, v);
    assert_eq!(s.writes, 1);
}

#[test]
fn lost_commit_then_superseded_is_still_unknown() {
    let t = Backend::default();
    t.0.lock().unwrap().fault = Fault::LostThenSuperseded;
    let c = AtomicBool::new(false);
    assert_eq!(run(publish(&t, "head", None, b"op-A", &request(&c))),
        Err(RemoteError::UnknownCommit));
    let s = t.0.lock().unwrap();
    assert_eq!(s.head.as_ref().unwrap().bytes, b"op-C");
    assert_eq!(s.writes, 1);
    assert_eq!(s.sequence, 2);
}

#[test]
fn lost_before_commit_remains_unknown() {
    let t = Backend::default();
    t.0.lock().unwrap().fault = Fault::LostBeforeCommit;
    let c = AtomicBool::new(false);
    assert_eq!(run(publish(&t, "head", None, b"op-A", &request(&c))),
        Err(RemoteError::UnknownCommit));
    let s = t.0.lock().unwrap();
    assert!(s.head.is_none());
    assert_eq!(s.writes, 1);
}

#[test]
fn cancelled_before_publication_does_not_write() {
    let t = Backend::default();
    let c = AtomicBool::new(true);
    assert_eq!(run(publish(&t, "head", None, b"op-A", &request(&c))),
        Err(RemoteError::Cancelled));
    assert_eq!(t.0.lock().unwrap().writes, 0);
}
