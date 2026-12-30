//! Host-side, fixed-length image of already encoded actor state. No pointers,
//! mailbox, identity, supervisor or delivery authority are inherited here.
use crate::chunks::ChunkStore;
use std::{
    io,
    sync::{Arc, OnceLock},
};

struct Page {
    bytes: Box<[u8]>,
    id: OnceLock<String>,
}
impl Clone for Page {
    fn clone(&self) -> Self {
        Self {
            bytes: self.bytes.clone(),
            id: OnceLock::new(),
        }
    }
}

/// Forking copies a bounded table of references. The borrow binds all cached
/// IDs to one immutable store. The supervisor must retain referenced chunks
/// until publication completes. All store calls are synchronous worker I/O.
pub struct Image<'a, S: ChunkStore> {
    store: &'a S,
    pages: Vec<Arc<Page>>,
    width: usize,
    len: usize,
}

impl<'a, S: ChunkStore> Image<'a, S> {
    pub fn new(store: &'a S, state: &[u8], page_bytes: usize, budget: usize) -> io::Result<Self> {
        if page_bytes == 0 || state.len() > budget || state.len().div_ceil(page_bytes) > 65536 {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let pages = state
            .chunks(page_bytes)
            .map(|bytes| {
                Arc::new(Page {
                    bytes: bytes.into(),
                    id: OnceLock::new(),
                })
            })
            .collect();
        Ok(Self {
            store,
            pages,
            width: page_bytes,
            len: state.len(),
        })
    }

    pub fn fork(&self) -> Self {
        Self {
            store: self.store,
            pages: self.pages.clone(),
            width: self.width,
            len: self.len,
        }
    }

    /// Check the whole range before modifying any page. Equal bytes are a no-op.
    pub fn write(&mut self, mut at: usize, mut data: &[u8]) -> io::Result<()> {
        if at > self.len || data.len() > self.len - at {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        while !data.is_empty() {
            let page = &mut self.pages[at / self.width];
            let offset = at % self.width;
            let n = data.len().min(page.bytes.len() - offset);
            if page.bytes[offset..offset + n] != data[..n] {
                let page = Arc::make_mut(page);
                page.id.take();
                page.bytes[offset..offset + n].copy_from_slice(&data[..n]);
            }
            data = &data[n..];
            at += n;
        }
        Ok(())
    }

    /// Return ordered IDs only when all puts succeeded. Concurrent writers of
    /// an identical frozen page can race to submit the same idempotent put.
    /// Publication and the ownership CAS are separate supervisor operations.
    pub fn stage(&self) -> io::Result<Vec<String>> {
        self.pages
            .iter()
            .map(|page| {
                if let Some(id) = page.id.get() {
                    return Ok(id.clone());
                }
                let id = self.store.put_verified(&page.bytes)?;
                if id != crate::digest(&page.bytes) {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                let _ = page.id.set(id.clone());
                Ok(id)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{chunks::restore, Store};
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    struct Meter {
        inner: Store,
        calls: AtomicUsize,
        fail: usize,
    }
    impl ChunkStore for Meter {
        fn put_verified(&self, bytes: &[u8]) -> io::Result<String> {
            if self.calls.fetch_add(1, SeqCst) + 1 == self.fail {
                return Err(io::ErrorKind::Interrupted.into());
            }
            self.inner.put(bytes)
        }
        fn get_verified(&self, id: &str) -> io::Result<Vec<u8>> {
            self.inner.get(id)
        }
        fn get_verified_bounded(&self, id: &str, limit: usize) -> io::Result<Vec<u8>> {
            self.inner.get_bounded(id, limit)
        }
    }
    #[test]
    fn fork_and_cross_page_write() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let m = Meter {
            inner: Store::open(dir.path())?,
            calls: AtomicUsize::new(0),
            fail: 0,
        };
        let mut parent = Image::new(&m, b"abcdefghij", 4, 10)?;
        let mut child = parent.fork();
        let frozen = parent.fork();
        let old = frozen.stage()?;
        child.write(2, b"cd")?;
        assert!(Arc::ptr_eq(&child.pages[0], &parent.pages[0]));
        child.write(3, b"XYZ")?;
        assert!(Arc::ptr_eq(&child.pages[2], &parent.pages[2]));
        assert!(!Arc::ptr_eq(&child.pages[0], &parent.pages[0]));
        assert_eq!(restore(&m, &child.stage()?, 10)?, b"abcXYZghij");
        assert_eq!(m.calls.load(SeqCst), 5);
        parent.write(9, b"!")?;
        assert_eq!(restore(&m, &parent.stage()?, 10)?, b"abcdefghi!");
        assert_eq!(frozen.stage()?, old);
        assert_eq!(restore(&m, &old, 10)?, b"abcdefghij");
        assert_eq!(m.calls.load(SeqCst), 6);
        let weak = Arc::downgrade(&child.pages[0]);
        drop(child);
        assert!(weak.upgrade().is_none());
        Ok(())
    }
    #[test]
    fn partial_put_retry_and_unique_mutation() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let m = Meter {
            inner: Store::open(dir.path())?,
            calls: AtomicUsize::new(0),
            fail: 2,
        };
        let mut image = Image::new(&m, b"abcdef", 2, 6)?;
        assert!(image.stage().is_err());
        let original = image.stage()?;
        assert_eq!(m.calls.load(SeqCst), 4);
        assert!(image.write(5, b"xx").is_err());
        assert!(image.write(usize::MAX, b"x").is_err());
        assert_eq!(image.stage()?, original);
        image.write(5, b"z")?;
        assert_eq!(restore(&m, &image.stage()?, 6)?, b"abcdez");
        assert_eq!(m.calls.load(SeqCst), 5);
        assert!(Image::new(&m, b"a", 0, 10).is_err());
        assert!(Image::new(&m, b"ab", 1, 1).is_err());
        assert!(Image::new(&m, &vec![0; 65537], 1, 65537).is_err());
        Ok(())
    }
    #[test]
    fn ten_thousand_forks_share_clean_pages() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let store = Store::open(dir.path())?;
        let parent = Image::new(&store, &[7; 8192], 4096, 8192)?;
        let mut children: Vec<_> = (0..10000).map(|_| parent.fork()).collect();
        assert_eq!(Arc::strong_count(&parent.pages[0]), 10001);
        for (i, child) in children.iter_mut().enumerate().step_by(100) {
            child.write(0, &(i as u64).to_le_bytes())?;
        }
        assert_eq!(Arc::strong_count(&parent.pages[0]), 9901);
        assert_eq!(Arc::strong_count(&parent.pages[1]), 10001);
        drop(children);
        for page in &parent.pages {
            assert_eq!(Arc::strong_count(page), 1);
        }
        Ok(())
    }
}
