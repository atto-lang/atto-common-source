//! Deterministic in-memory fault model; not durable storage.
use crate::{digest,remote::{RemoteChunks,RemoteError,Request,Pending}};
use std::{collections::{BTreeMap,VecDeque},sync::Mutex};
#[derive(Clone,Copy,Debug)]
pub enum Fault { BeforeWrite, LostAck, CorruptRead }
#[derive(Default)]
struct State { objects:BTreeMap<String,Vec<u8>>, faults:VecDeque<Fault> }
#[derive(Default)]
pub struct Mock { state:Mutex<State> }
impl Mock {
 pub fn inject(&self,f:Fault){self.state.lock().unwrap().faults.push_back(f);}
 pub fn count(&self)->usize{self.state.lock().unwrap().objects.len()}
}
impl RemoteChunks for Mock {
 fn put<'a>(&'a self,bytes:&'a [u8],request:Request<'a>)->Pending<'a,String>{
 Box::pin(async move {
 request.check()?;let id=digest(bytes);let mut s=self.state.lock().unwrap();
 request.check()?;
 let fault=match s.faults.front(){Some(Fault::BeforeWrite|Fault::LostAck)=>s.faults.pop_front(),_=>None};
 if matches!(fault,Some(Fault::BeforeWrite)){return Err(RemoteError::Retryable)}
 if let Some(old)=s.objects.get(&id){if old!=bytes{return Err(RemoteError::Integrity)}}else{s.objects.insert(id.clone(),bytes.to_vec());}
 if matches!(fault,Some(Fault::LostAck)){return Err(RemoteError::UnknownCommit)} Ok(id)
 })
 }
 fn get<'a>(&'a self,id:&'a str,max_bytes:usize,request:Request<'a>)->Pending<'a,Vec<u8>>{
 Box::pin(async move {
 request.check()?;let mut s=self.state.lock().unwrap();request.check()?;
 let b=s.objects.get(id).ok_or(RemoteError::NotFound)?;
 if b.len()>max_bytes{return Err(RemoteError::Integrity)}
 let mut b=b.clone();
 if matches!(s.faults.front(),Some(Fault::CorruptRead)){s.faults.pop_front();b.push(0);}
 if digest(&b)!=id{return Err(RemoteError::Integrity)} Ok(b)
 })
 }
}
#[cfg(test)] mod tests {
 use super::*;use std::{sync::{Arc,atomic::AtomicBool},task::{Wake,Waker,Context,Poll},time::{Instant,Duration}};
 struct Noop;impl Wake for Noop{fn wake(self:Arc<Self>){}}
 fn ready<T>(mut f:Pending<'_,T>)->Result<T,RemoteError>{let w=Waker::from(Arc::new(Noop));match f.as_mut().poll(&mut Context::from_waker(&w)){Poll::Ready(r)=>r,Poll::Pending=>panic!("mock must be immediate")}}
 #[test] fn lost_ack_retry_and_corruption(){
 let m=Mock::default();let c=AtomicBool::new(false);let req=||Request{deadline:Instant::now()+Duration::from_secs(60),cancelled:&c};
 m.inject(Fault::BeforeWrite);assert_eq!(ready(m.put(b"state",req())),Err(RemoteError::Retryable));assert_eq!(m.count(),0);
 m.inject(Fault::LostAck);assert_eq!(ready(m.put(b"state",req())),Err(RemoteError::UnknownCommit));assert_eq!(m.count(),1);
 let id=ready(m.put(b"state",req())).unwrap();assert_eq!(m.count(),1);
 assert_eq!(ready(m.get(&id,5,req())).unwrap(),b"state");
 m.inject(Fault::CorruptRead);assert_eq!(ready(m.get(&id,5,req())),Err(RemoteError::Integrity));
 c.store(true,std::sync::atomic::Ordering::Release);assert_eq!(ready(m.put(b"other",req())),Err(RemoteError::Cancelled));assert_eq!(m.count(),1);
 }
}
