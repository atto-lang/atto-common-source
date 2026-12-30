//! Remote chunk contract prototype. No provider implementation yet.
use std::{future::Future,pin::Pin,time::Instant};
pub type Pending<'a,T> = Pin<Box<dyn Future<Output=Result<T,RemoteError>>+Send+'a>>;
#[derive(Debug,PartialEq,Eq)]
pub enum RemoteError { Cancelled, Deadline, Retryable, Unauthorized, Integrity, Conflict, NotFound, UnknownCommit }
pub struct Request<'a> { pub deadline:Instant, pub cancelled:&'a std::sync::atomic::AtomicBool }
impl Request<'_> {
 pub fn check(&self)->Result<(),RemoteError>{
 if self.cancelled.load(std::sync::atomic::Ordering::Acquire){return Err(RemoteError::Cancelled)}
 if Instant::now()>=self.deadline{return Err(RemoteError::Deadline)} Ok(())
 }
}
/// Implementations must enforce deadline/cancellation during I/O, not merely at entry.
/// Put is immutable and idempotent by digest. A successful result means verified durable
/// object publication under the adapter's documented provider contract.
pub trait RemoteChunks:Send+Sync {
 fn put<'a>(&'a self, bytes:&'a [u8], request:Request<'a>)->Pending<'a,String>;
 fn get<'a>(&'a self, digest:&'a str, max_bytes:usize, request:Request<'a>)->Pending<'a,Vec<u8>>;
}
#[cfg(test)] mod tests {
 use super::*;use std::sync::atomic::AtomicBool;
 #[test] fn request_guards(){let c=AtomicBool::new(false);assert_eq!(Request{deadline:Instant::now(),cancelled:&c}.check(),Err(RemoteError::Deadline));c.store(true,std::sync::atomic::Ordering::Release);assert_eq!(Request{deadline:Instant::now(),cancelled:&c}.check(),Err(RemoteError::Cancelled));}
}
