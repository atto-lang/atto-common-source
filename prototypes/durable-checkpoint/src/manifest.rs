//! Versioned checkpoint manifest wire format v1 (prototype).
//! Big-endian fixed-width integers; ordered chunk references; no native pointers.
use std::io::{self,Read};
#[derive(Debug,PartialEq,Eq)]
pub struct Manifest {
 pub actor:[u8;16], pub schema:[u8;32], pub code:[u8;32],
 pub epoch:u64, pub mailbox_cursor:u64, pub chunks:Vec<[u8;32]>,
}
const MAX_CHUNKS:usize=65536;
fn invalid()->io::Error {io::Error::new(io::ErrorKind::InvalidData,"invalid checkpoint manifest")}
fn take<const N:usize>(r:&mut &[u8])->io::Result<[u8;N]>{let mut a=[0;N];r.read_exact(&mut a)?;Ok(a)}
impl Manifest {
 pub fn encode(&self)->io::Result<Vec<u8>>{
  if self.chunks.len()>MAX_CHUNKS{return Err(invalid())}
  let mut b=b"ATCP\x00\x01".to_vec();
  b.extend(self.actor);b.extend(self.schema);b.extend(self.code);
  b.extend(self.epoch.to_be_bytes());b.extend(self.mailbox_cursor.to_be_bytes());
  b.extend((self.chunks.len() as u32).to_be_bytes());
  for c in &self.chunks {b.extend(c);} Ok(b)
 }
 pub fn decode(mut b:&[u8])->io::Result<Self>{
  if &take::<6>(&mut b)?!=b"ATCP\x00\x01"{return Err(invalid())}
  let actor=take(&mut b)?;let schema=take(&mut b)?;let code=take(&mut b)?;
  let epoch=u64::from_be_bytes(take(&mut b)?);let mailbox_cursor=u64::from_be_bytes(take(&mut b)?);
  let n=u32::from_be_bytes(take(&mut b)?) as usize;
  if n>MAX_CHUNKS || b.len()!=n*32{return Err(invalid())}
  let mut chunks=Vec::with_capacity(n);for _ in 0..n{chunks.push(take(&mut b)?);}
  Ok(Self{actor,schema,code,epoch,mailbox_cursor,chunks})
 }
}
#[cfg(test)] mod tests {
 use super::*;
 #[test] fn canonical_and_malformed(){
 let m=Manifest{actor:[1;16],schema:[2;32],code:[3;32],epoch:7,mailbox_cursor:9,chunks:vec![[4;32],[5;32]]};
 let b=m.encode().unwrap();assert_eq!(b.len(),170);assert_eq!(Manifest::decode(&b).unwrap(),m);
 for i in 0..b.len(){assert!(Manifest::decode(&b[..i]).is_err());}
 let mut extra=b.clone();extra.push(0);assert!(Manifest::decode(&extra).is_err());
 let mut version=b;version[5]=2;assert!(Manifest::decode(&version).is_err());
 }
}
