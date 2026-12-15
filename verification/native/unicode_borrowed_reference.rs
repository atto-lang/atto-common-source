//! Host reference adapter. Not Atto runtime authority or a compressed32 ABI.
//! No unsafe, no allocator, no ownership token fabricated from an integer.
#![no_std]
#![forbid(unsafe_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextError { Bounds, Malformed, InvalidScalar, Capacity }
const LIMIT: u64 = 1u64 << 32;
fn extent(n: usize, start: u64, len: u64) -> Result<(usize,usize),TextError> {
    let n = n as u64;
    if n > LIMIT || start > n || len > n-start { return Err(TextError::Bounds); }
    // Both endpoints are bounded by an actual slice's usize length.
    Ok((start as usize,(start+len) as usize))
}
pub struct Cursor<'a> { bytes: &'a [u8], pos: usize }
impl<'a> Cursor<'a> {
    // Input is an existing trusted Rust read borrow. No raw ref32 conversion.
    pub fn new(storage: &'a [u8], start:u64, len:u64) -> Result<Self,TextError> {
        let (a,b)=extent(storage.len(),start,len)?;
        Ok(Self { bytes: &storage[a..b], pos: 0 })
    }
    pub fn position(&self) -> u64 { self.pos as u64 }
    // End is Ok(None); malformed is non-advancing Err. No replacement.
    pub fn next_scalar(&mut self) -> Result<Option<u32>,TextError> {
        let rest=&self.bytes[self.pos..];
        if rest.is_empty() { return Ok(None); }
        let w=match rest[0] { 0..=127=>1,194..=223=>2,224..=239=>3,240..=244=>4,_=>return Err(TextError::Malformed) };
        let bytes=rest.get(..w).ok_or(TextError::Malformed)?;
        // Independent native strict oracle, deliberately not a second Atto grammar.
        let text=core::str::from_utf8(bytes).map_err(|_|TextError::Malformed)?;
        let cp=text.chars().next().ok_or(TextError::Malformed)? as u32;
        self.pos+=w;
        Ok(Some(cp))
    }
}
// One scalar only, exclusive borrowed output. All fallible checks precede
// the write; bytes outside the exact destination range stay untouched.
pub fn encode_into(storage:&mut [u8],start:u64,len:u64,cursor:u64,scalar:u32)->Result<u64,TextError>{
    let (a,b)=extent(storage.len(),start,len)?;
    if cursor>len {return Err(TextError::Bounds);}
    let c=core::char::from_u32(scalar).ok_or(TextError::InvalidScalar)?;
    let w=c.len_utf8();
    if w as u64>len-cursor {return Err(TextError::Capacity);}
    let p=a+cursor as usize;
    let mut staged=[0u8;4];
    let encoded=c.encode_utf8(&mut staged).as_bytes();
    debug_assert!(p+w<=b);
    storage[p..p+w].copy_from_slice(encoded);
    Ok(cursor+w as u64)
}
