//! Host reference for the compatible contiguous UTF-8 representation.
//! Logical byte limit only. The guest allocator must separately charge
//! actual capacity and temporary overlap during reallocation.
use std::fmt::Write;

#[derive(Debug, PartialEq)]
enum Error {
    Limit,
    Allocation,
    InvalidUtf8,
}

struct Builder {
    bytes: Vec<u8>,
    limit: usize,
}

impl Builder {
    fn new(limit: usize) -> Self {
        Self {
            bytes: Vec::new(),
            limit,
        }
    }

    fn reserve(&mut self, count: usize) -> Result<(), Error> {
        let used = self.bytes.len();
        if count > self.limit - used {
            return Err(Error::Limit);
        }
        let required = used + count;
        let capacity = self.bytes.capacity();
        if required > capacity {
            let target = capacity.saturating_mul(2).min(self.limit).max(required);
            self.bytes
                .try_reserve_exact(target - used)
                .map_err(|_| Error::Allocation)?;
        }
        Ok(())
    }

    fn append(&mut self, text: &str) -> Result<(), Error> {
        self.reserve(text.len())?;
        self.bytes.extend_from_slice(text.as_bytes());
        Ok(())
    }

    fn append_utf8(&mut self, input: &[u8]) -> Result<(), Error> {
        if input.len() > self.limit - self.bytes.len() {
            return Err(Error::Limit);
        }
        self.append(std::str::from_utf8(input).map_err(|_| Error::InvalidUtf8)?)
    }

    fn as_utf8(&self) -> &str {
        std::str::from_utf8(&self.bytes).expect("only valid UTF-8 is committed")
    }

    fn into_string(self) -> String {
        String::from_utf8(self.bytes).expect("only valid UTF-8 is committed")
    }
}

impl Write for Builder {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        self.append(s).map_err(|_| std::fmt::Error)
    }
}

#[test]
fn borrowed_append_and_consuming_finish_preserve_allocation() {
    let mut b = Builder::new(8192);
    b.reserve(8192).unwrap();
    let ptr = b.bytes.as_ptr();
    for _ in 0..4096 {
        b.append("é").unwrap();
    }
    assert_eq!(b.as_utf8(), "é".repeat(4096));
    assert_eq!(b.append("!"), Err(Error::Limit));
    let s = b.into_string();
    assert_eq!(s.len(), 8192);
    assert_eq!(ptr, s.as_ptr());
}

#[test]
fn rejects_without_committing() {
    let mut b = Builder::new(usize::MAX);
    b.append("a\0😀").unwrap();
    for invalid in [
        &[0x80][..],
        &[0xc0, 0x80],
        &[0xed, 0xa0, 0x80],
        &[0xf0, 0x90],
    ] {
        assert_eq!(b.append_utf8(invalid), Err(Error::InvalidUtf8));
    }
    assert_eq!(b.reserve(usize::MAX), Err(Error::Limit));
    assert_eq!(b.reserve(isize::MAX as usize), Err(Error::Allocation));
    assert_eq!(b.as_utf8(), "a\0😀");
}

#[test]
fn formatting_and_buffer_input() {
    let mut b = Builder::new(64);
    b.append_utf8("中".as_bytes()).unwrap();
    write!(&mut b, "{}:{}", i64::MIN, i64::MAX).unwrap();
    assert_eq!(
        b.into_string(),
        "中-9223372036854775808:9223372036854775807"
    );
}
