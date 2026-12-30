//! Bounded idempotent retries for immutable chunk writes. No manifest retries here.
use crate::{digest,remote::{RemoteChunks,RemoteError,Request}};
pub async fn put_retry(store:&impl RemoteChunks,bytes:&[u8],req:&Request<'_>,attempts:usize)->Result<String,RemoteError>{
 if attempts==0{return Err(RemoteError::Retryable)}
 let id=digest(bytes);
 let mut last=RemoteError::Retryable;
 for _ in 0..attempts {
 req.check()?;
 match store.put(bytes,Request{deadline:req.deadline,cancelled:req.cancelled}).await {
 Ok(actual) if actual==id=>return Ok(actual),
 Ok(_)=>return Err(RemoteError::Integrity),
 Err(RemoteError::UnknownCommit)=>{
 last=RemoteError::UnknownCommit;
 match store.get(&id,bytes.len(),Request{deadline:req.deadline,cancelled:req.cancelled}).await{
 Ok(b) if b==bytes=>return Ok(id),
 Ok(_)=>return Err(RemoteError::Integrity),
 Err(RemoteError::NotFound|RemoteError::Retryable|RemoteError::UnknownCommit)=>{},
 Err(e)=>return Err(e),
 }
 },
 Err(RemoteError::Retryable)=>{},
 Err(e)=>return Err(e),
 }
 }
 Err(last)
}
#[cfg(test)] mod tests{
 use super::*;use crate::mock_remote::{Mock,Fault};use std::{sync::{Arc,atomic::AtomicBool},task::{Wake,Waker,Context,Poll},time::{Instant,Duration},future::Future};
 struct Noop;impl Wake for Noop{fn wake(self:Arc<Self>){}}
 #[test] fn reconcile_lost_ack(){
 let m=Mock::default();m.inject(Fault::LostAck);let c=AtomicBool::new(false);let r=Request{deadline:Instant::now()+Duration::from_secs(60),cancelled:&c};
 let mut f=Box::pin(put_retry(&m,b"state",&r,1));let w=Waker::from(Arc::new(Noop));assert_eq!(f.as_mut().poll(&mut Context::from_waker(&w)),Poll::Ready(Ok(digest(b"state"))));assert_eq!(m.count(),1);
 }
}
