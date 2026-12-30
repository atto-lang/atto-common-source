//! Synchronous local chunk contract. Remote adapters require explicit async/effect contracts.
use crate::Store;
use std::io;
pub trait ChunkStore {
 fn put_verified(&self,bytes:&[u8])->io::Result<String>;
 fn get_verified(&self,id:&str)->io::Result<Vec<u8>>;
 fn get_verified_bounded(&self,id:&str,limit:usize)->io::Result<Vec<u8>>;
}
impl ChunkStore for Store {
 fn get_verified_bounded(&self,id:&str,limit:usize)->io::Result<Vec<u8>>{self.get_bounded(id,limit)}
 fn put_verified(&self,bytes:&[u8])->io::Result<String>{self.put(bytes)}
 fn get_verified(&self,id:&str)->io::Result<Vec<u8>>{self.get(id)}
}
/// Ordered fixed-size chunks; unchanged aligned chunks are deduplicated by the store.
pub fn snapshot(store:&impl ChunkStore,bytes:&[u8],size:usize)->io::Result<Vec<String>>{
 if size==0{return Err(io::Error::new(io::ErrorKind::InvalidInput,"zero chunk size"));}
 bytes.chunks(size).map(|c|store.put_verified(c)).collect()
}
pub fn restore(store:&impl ChunkStore,ids:&[String],limit:usize)->io::Result<Vec<u8>>{
 let mut out=Vec::new();
 for id in ids {let b=store.get_verified_bounded(id,limit-out.len())?;if b.len()>limit.saturating_sub(out.len()){return Err(io::Error::new(io::ErrorKind::InvalidData,"restore limit"));}out.extend(b);}
 Ok(out)
}
#[cfg(test)] mod tests {
 use super::*;
 #[test] fn incremental_and_restore()->io::Result<()>{
 let d=tempfile::tempdir()?;let s=Store::open(d.path())?;
 let a=snapshot(&s,b"aaaabbbbcccc",4)?;let b=snapshot(&s,b"aaaaxxxxcccc",4)?;
 assert_eq!(a[0],b[0]);assert_ne!(a[1],b[1]);assert_eq!(a[2],b[2]);
 assert_eq!(restore(&s,&a,12)?,b"aaaabbbbcccc");assert_eq!(restore(&s,&b,12)?,b"aaaaxxxxcccc");
 assert!(restore(&s,&b,11).is_err());assert!(snapshot(&s,b"x",0).is_err());Ok(())
 }
}
