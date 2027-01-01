//! Local immutable chunk prototype; not a distributed ownership authority.
use sha2::{Digest,Sha256};
use std::{fs,io::{self,Read,Write},path::{Path,PathBuf}};
pub fn digest(bytes:&[u8])->String { format!("{:x}",Sha256::digest(bytes)) }
pub struct Store { root:PathBuf }
impl Store {
 pub fn open(root:&Path)->io::Result<Self>{fs::create_dir_all(root)?; Ok(Self{root:root.into()})}
 pub fn put(&self,bytes:&[u8])->io::Result<String>{
  let id=digest(bytes); let path=self.root.join(&id);
  let mut tmp=tempfile::NamedTempFile::new_in(&self.root)?;
  tmp.write_all(bytes)?; tmp.as_file().sync_all()?;
  match tmp.persist_noclobber(&path) {Ok(_)=>{},Err(e) if e.error.kind()==io::ErrorKind::AlreadyExists=>{},Err(e)=>return Err(e.error)}
  if self.get_bounded(&id,bytes.len())? != bytes {return Err(io::Error::new(io::ErrorKind::InvalidData,"chunk mismatch"));}
  fs::File::open(&self.root)?.sync_all()?; Ok(id)
 }
 pub fn get(&self,id:&str)->io::Result<Vec<u8>>{
  self.get_bounded(id,usize::MAX)
 }
 pub fn get_bounded(&self,id:&str,limit:usize)->io::Result<Vec<u8>>{
  if id.len()!=64 || !id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)){return Err(io::Error::new(io::ErrorKind::InvalidInput,"invalid digest"));}
  let bytes=read_bounded(fs::File::open(self.root.join(id))?,limit)?;
  if digest(&bytes)!=id{return Err(io::Error::new(io::ErrorKind::InvalidData,"corrupt chunk"));} Ok(bytes)
 }
}
fn read_bounded(reader: impl Read, limit: usize) -> io::Result<Vec<u8>> {
    let mut bytes=Vec::new();
    reader.take((limit as u64).saturating_add(1)).read_to_end(&mut bytes)?;
    if bytes.len()>limit {return Err(io::Error::new(io::ErrorKind::InvalidData,"restore limit"));}
    Ok(bytes)
}
#[test]
fn bounded_reader_stops_after_one_overflow_byte() {
    let mut src=io::Cursor::new([1u8;128]);
    assert!(read_bounded(&mut src,3).is_err());
    assert_eq!(src.position(),4);
    assert_eq!(read_bounded(&b"abc"[..],3).unwrap(),b"abc");
    assert!(read_bounded(&b"x"[..],0).is_err());
}
#[cfg(test)] mod tests {
 use super::*;
 #[test] fn roundtrip_and_dedup(){let d=tempfile::tempdir().unwrap();let s=Store::open(d.path()).unwrap();let a=s.put(b"state").unwrap();assert_eq!(a,s.put(b"state").unwrap());assert_eq!(s.get(&a).unwrap(),b"state");}
 #[test] fn corruption_and_traversal(){let d=tempfile::tempdir().unwrap();let s=Store::open(d.path()).unwrap();let a=s.put(b"state").unwrap();fs::write(d.path().join(&a),b"bad").unwrap();assert!(s.get(&a).is_err());assert!(s.get("../secret").is_err());}
}

pub mod manifest;

pub mod ledger;

pub mod chunks;
pub mod cow;

pub mod remote;

pub mod mock_remote;

pub mod retry;

pub mod state;

pub mod s3;

pub mod remote_manifest;

pub mod fs_bucket;

pub mod reclamation;

pub mod bucket;

#[cfg(feature = "s3-sdk")]
pub mod s3_sdk;

#[cfg(feature = "s3-sdk")]
pub mod backoff;
