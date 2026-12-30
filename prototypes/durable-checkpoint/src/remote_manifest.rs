//! Provider-neutral manifest CAS contract. A token is opaque, not an ownership lease.
use crate::remote::{Pending,Request,RemoteError};
#[derive(Debug,Clone,PartialEq,Eq)]pub struct Version(pub String);
#[derive(Debug,Clone,PartialEq,Eq)]pub struct Head{pub version:Version,pub bytes:Vec<u8>}
pub trait ManifestTransport:Send+Sync{
 fn read<'a>(&'a self,key:&'a str,max:usize,req:Request<'a>)->Pending<'a,Option<Head>>;
 fn replace<'a>(&'a self,key:&'a str,expected:Option<&'a Version>,bytes:&'a [u8],req:Request<'a>)->Pending<'a,Version>;
}
/// Never blindly retry a mutable publication after an ambiguous response.
/// Exact bytes must include a unique publication identity supplied by the caller.
pub async fn publish(t:&impl ManifestTransport,key:&str,expected:Option<&Version>,bytes:&[u8],req:&Request<'_>)->Result<Version,RemoteError>{
 req.check()?;
 match t.replace(key,expected,bytes,Request{deadline:req.deadline,cancelled:req.cancelled}).await{
 Err(RemoteError::UnknownCommit)=>{
 match t.read(key,bytes.len(),Request{deadline:req.deadline,cancelled:req.cancelled}).await{
 Ok(Some(h)) if h.bytes==bytes=>Ok(h.version),
 _=>Err(RemoteError::UnknownCommit)
 }
 },r=>r
 }
}
