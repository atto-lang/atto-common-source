//! S3-compatible conditional transport boundary; signing and HTTP are supplied by caller.
use crate::{digest,remote::{RemoteChunks,RemoteError,Request,Pending}};
pub enum Create { Created, Exists }
pub trait ConditionalTransport:Send+Sync {
 fn create<'a>(&'a self,key:&'a str,bytes:&'a [u8],req:Request<'a>)->Pending<'a,Create>;
 fn read<'a>(&'a self,key:&'a str,max:usize,req:Request<'a>)->Pending<'a,Vec<u8>>;
}
pub struct S3Chunks<T>{pub transport:T}
impl<T:ConditionalTransport> RemoteChunks for S3Chunks<T>{
 fn put<'a>(&'a self,bytes:&'a [u8],req:Request<'a>)->Pending<'a,String>{Box::pin(async move{
 req.check()?;let id=digest(bytes);let key=format!("chunks/{id}");
 match self.transport.create(&key,bytes,Request{deadline:req.deadline,cancelled:req.cancelled}).await?{
 Create::Created=>Ok(id),
 Create::Exists=>{let b=self.transport.read(&key,bytes.len(),req).await?;if b!=bytes{return Err(RemoteError::Integrity)}Ok(id)}
 }
 })}
 fn get<'a>(&'a self,id:&'a str,max:usize,req:Request<'a>)->Pending<'a,Vec<u8>>{Box::pin(async move{
 req.check()?;if id.len()!=64||!id.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(RemoteError::Integrity)}
 let b=self.transport.read(&format!("chunks/{id}"),max,req).await?;
 if b.len()>max||digest(&b)!=id{return Err(RemoteError::Integrity)}Ok(b)
 })}
}
