//! Crash-atomic local filesystem object/bucket storage adapter.
//!
//! Implements both [`ConditionalTransport`] (`If-None-Match: "*"`) and
//! [`ManifestTransport`] (`If-None-Match: "*"` / `If-Match: "<strong-etag>"`)
//! over a local directory using staged temporary files, `fsync`, atomic
//! link/rename publication, and parent directory `fsync`.
use crate::{
    digest,
    remote::{Pending, RemoteError, Request},
    remote_manifest::{Head, ManifestTransport, Version},
    s3::{ConditionalTransport, Create},
};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

const MAX_KEY_BYTES: usize = 512;
const MAX_SEGMENT_BYTES: usize = 128;

pub struct FsBucket {
    objects: PathBuf,
    staging: PathBuf,
    cas_lock: Mutex<()>,
}

fn valid_etag(tag: &str) -> bool {
    let b = tag.as_bytes();
    b.len() > 2
        && b[0] == b'"'
        && b[b.len() - 1] == b'"'
        && b[1..b.len() - 1]
            .iter()
            .all(|v| v.is_ascii_graphic() && *v != b'"' && *v != b',')
}

fn strong_etag(bytes: &[u8]) -> Version {
    Version(format!("\"{}\"", digest(bytes)))
}

fn sync_dir(dir: &Path) -> io::Result<()> {
    fs::File::open(dir)?.sync_all()
}

fn read_bounded_file(path: &Path, max: usize) -> Result<Option<Vec<u8>>, RemoteError> {
    let file = match fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(RemoteError::Retryable),
    };
    let limit = u64::try_from(max).unwrap_or(u64::MAX).saturating_add(1);
    let mut bytes = Vec::new();
    file.take(limit)
        .read_to_end(&mut bytes)
        .map_err(|_| RemoteError::Retryable)?;
    if bytes.len() > max {
        return Err(RemoteError::Integrity);
    }
    Ok(Some(bytes))
}

impl FsBucket {
    pub fn open(root: &Path) -> io::Result<Self> {
        let objects = root.join("objects");
        let staging = root.join("staging");
        fs::create_dir_all(&objects)?;
        fs::create_dir_all(&staging)?;
        sync_dir(root)?;
        Ok(Self {
            objects,
            staging,
            cas_lock: Mutex::new(()),
        })
    }

    pub fn object_path(&self, key: &str) -> Result<PathBuf, RemoteError> {
        if key.is_empty() || key.len() > MAX_KEY_BYTES {
            return Err(RemoteError::Integrity);
        }
        let mut out = self.objects.clone();
        for seg in key.split('/') {
            if seg.is_empty()
                || seg.len() > MAX_SEGMENT_BYTES
                || seg == "."
                || seg == ".."
                || !seg
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            {
                return Err(RemoteError::Integrity);
            }
            out.push(seg);
        }
        Ok(out)
    }

    fn stage_file(&self, bytes: &[u8]) -> Result<tempfile::NamedTempFile, RemoteError> {
        let mut tmp =
            tempfile::NamedTempFile::new_in(&self.staging).map_err(|_| RemoteError::Retryable)?;
        tmp.write_all(bytes).map_err(|_| RemoteError::Retryable)?;
        tmp.as_file()
            .sync_all()
            .map_err(|_| RemoteError::Retryable)?;
        Ok(tmp)
    }
}

impl ConditionalTransport for FsBucket {
    fn create<'a>(&'a self, key: &'a str, bytes: &'a [u8], req: Request<'a>) -> Pending<'a, Create> {
        Box::pin(async move {
            req.check()?;
            let target = self.object_path(key)?;
            let parent = target.parent().ok_or(RemoteError::Integrity)?;
            fs::create_dir_all(parent).map_err(|_| RemoteError::Retryable)?;
            let tmp = self.stage_file(bytes)?;
            req.check()?;
            match tmp.persist_noclobber(&target) {
                Ok(_) => {
                    sync_dir(parent).map_err(|_| RemoteError::UnknownCommit)?;
                    Ok(Create::Created)
                }
                Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => Ok(Create::Exists),
                Err(_) => Err(RemoteError::UnknownCommit),
            }
        })
    }

    fn read<'a>(&'a self, key: &'a str, max: usize, req: Request<'a>) -> Pending<'a, Vec<u8>> {
        Box::pin(async move {
            req.check()?;
            let target = self.object_path(key)?;
            let bytes = read_bounded_file(&target, max)?.ok_or(RemoteError::NotFound)?;
            req.check()?;
            Ok(bytes)
        })
    }
}

impl ManifestTransport for FsBucket {
    fn read<'a>(&'a self, key: &'a str, max: usize, req: Request<'a>) -> Pending<'a, Option<Head>> {
        Box::pin(async move {
            req.check()?;
            let target = self.object_path(key)?;
            let _guard = self.cas_lock.lock().unwrap();
            let Some(bytes) = read_bounded_file(&target, max)? else {
                return Ok(None);
            };
            req.check()?;
            Ok(Some(Head {
                version: strong_etag(&bytes),
                bytes,
            }))
        })
    }

    fn replace<'a>(
        &'a self,
        key: &'a str,
        expected: Option<&'a Version>,
        bytes: &'a [u8],
        req: Request<'a>,
    ) -> Pending<'a, Version> {
        Box::pin(async move {
            req.check()?;
            if let Some(v) = expected {
                if !valid_etag(&v.0) {
                    return Err(RemoteError::Integrity);
                }
            }
            let target = self.object_path(key)?;
            let parent = target.parent().ok_or(RemoteError::Integrity)?;
            fs::create_dir_all(parent).map_err(|_| RemoteError::Retryable)?;
            let tmp = self.stage_file(bytes)?;
            // Cancellation before acquiring the CAS lock leaves the live head untouched.
            req.check()?;
            let _guard = self.cas_lock.lock().unwrap();
            match expected {
                None => match tmp.persist_noclobber(&target) {
                    Ok(_) => {}
                    Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => {
                        return Err(RemoteError::Conflict);
                    }
                    Err(_) => return Err(RemoteError::UnknownCommit),
                },
                Some(want) => {
                    let current = fs::read(&target).map_err(|e| {
                        if e.kind() == io::ErrorKind::NotFound {
                            RemoteError::Conflict
                        } else {
                            RemoteError::Retryable
                        }
                    })?;
                    if strong_etag(&current) != *want {
                        return Err(RemoteError::Conflict);
                    }
                    tmp.persist(&target)
                        .map_err(|_| RemoteError::UnknownCommit)?;
                }
            }
            sync_dir(parent).map_err(|_| RemoteError::UnknownCommit)?;
            Ok(strong_etag(bytes))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        future::Future,
        sync::{atomic::AtomicBool, Arc},
        task::{Context, Poll, Wake, Waker},
        time::{Duration, Instant},
    };

    struct Noop;
    impl Wake for Noop {
        fn wake(self: Arc<Self>) {}
    }

    fn run<F: Future>(f: F) -> F::Output {
        let mut f = Box::pin(f);
        let w = Waker::from(Arc::new(Noop));
        match f.as_mut().poll(&mut Context::from_waker(&w)) {
            Poll::Ready(out) => out,
            Poll::Pending => panic!("fs bucket must complete synchronously"),
        }
    }

    fn req(c: &AtomicBool) -> Request<'_> {
        Request {
            deadline: Instant::now() + Duration::from_secs(10),
            cancelled: c,
        }
    }

    #[test]
    fn key_traversal_and_conditional_semantics() {
        let dir = tempfile::tempdir().unwrap();
        let fs = FsBucket::open(dir.path()).unwrap();
        let c = AtomicBool::new(false);
        for bad in ["", "../escape", "a//b", "/abs", "a/./b", "a/b\0c"] {
            assert!(matches!(
                run(ConditionalTransport::create(&fs, bad, b"x", req(&c))),
                Err(RemoteError::Integrity)
            ));
        }
        assert!(matches!(
            run(ConditionalTransport::create(
                &fs,
                "tenants/t1/chunks/aa",
                b"hello",
                req(&c)
            )),
            Ok(Create::Created)
        ));
        assert!(matches!(
            run(ConditionalTransport::create(
                &fs,
                "tenants/t1/chunks/aa",
                b"other",
                req(&c)
            )),
            Ok(Create::Exists)
        ));
        assert_eq!(
            run(ConditionalTransport::read(
                &fs,
                "tenants/t1/chunks/aa",
                5,
                req(&c)
            )),
            Ok(b"hello".to_vec())
        );
        assert_eq!(
            run(ConditionalTransport::read(
                &fs,
                "tenants/t1/chunks/aa",
                4,
                req(&c)
            )),
            Err(RemoteError::Integrity)
        );
        let head_key = "tenants/t1/actors/01/head";
        assert_eq!(run(ManifestTransport::read(&fs, head_key, 64, req(&c))), Ok(None));
        let v1 = run(fs.replace(head_key, None, b"m1", req(&c))).unwrap();
        assert_eq!(
            run(fs.replace(head_key, None, b"m2", req(&c))),
            Err(RemoteError::Conflict)
        );
        let v2 = run(fs.replace(head_key, Some(&v1), b"m2", req(&c))).unwrap();
        assert_ne!(v1, v2);
        assert_eq!(
            run(fs.replace(head_key, Some(&v1), b"m3", req(&c))),
            Err(RemoteError::Conflict)
        );
        assert_eq!(
            run(fs.replace(head_key, Some(&Version("weak".into())), b"m3", req(&c))),
            Err(RemoteError::Integrity)
        );
    }
}
