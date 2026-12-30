//! Provisional canonical record envelope, not the full Atto value ABI.
use std::collections::BTreeMap;
pub const MAX_FIELDS:usize=4096;
pub const MAX_BYTES:usize=16*1024*1024;
#[derive(Debug,PartialEq,Eq)] pub enum Error{Limit,Malformed}
pub fn encode(fields:&BTreeMap<u32,Vec<u8>>)->Result<Vec<u8>,Error>{
 if fields.len()>MAX_FIELDS{return Err(Error::Limit)}
 let mut out=b"ATST\x00\x01".to_vec();out.extend((fields.len() as u32).to_be_bytes());
 for (id,b) in fields{if out.len().checked_add(8).and_then(|n| n.checked_add(b.len())).is_none_or(|n| n>MAX_BYTES){return Err(Error::Limit)}out.extend(id.to_be_bytes());out.extend((b.len() as u32).to_be_bytes());out.extend(b);}
 Ok(out)
}
fn word(b:&mut &[u8])->Result<u32,Error>{if b.len()<4{return Err(Error::Malformed)}let n=u32::from_be_bytes(b[..4].try_into().unwrap());*b=&b[4..];Ok(n)}
pub fn decode(mut b:&[u8])->Result<BTreeMap<u32,Vec<u8>>,Error>{
 if b.len()>MAX_BYTES{return Err(Error::Limit)}if !b.starts_with(b"ATST\x00\x01"){return Err(Error::Malformed)}b=&b[6..];
 let n=word(&mut b)? as usize;if n>MAX_FIELDS{return Err(Error::Limit)}
 let mut out=BTreeMap::new();let mut prev=None;
 for _ in 0..n{let id=word(&mut b)?;let len=word(&mut b)? as usize;if prev.is_some_and(|p|p>=id)||len>b.len(){return Err(Error::Malformed)}out.insert(id,b[..len].to_vec());b=&b[len..];prev=Some(id);}
 if !b.is_empty(){return Err(Error::Malformed)}Ok(out)
}
#[cfg(test)] mod tests{use super::*;#[test]fn roundtrip(){let m=BTreeMap::from([(1,vec![1,2]),(7,vec![3])]);let b=encode(&m).unwrap();assert_eq!(decode(&b),Ok(m));for i in 0..b.len(){assert!(decode(&b[..i]).is_err());}let mut bad=b;bad.push(0);assert!(decode(&bad).is_err());}}

#[cfg(test)]
mod limit_tests {
 use super::*;
 #[test]
 fn empty_field_header_cannot_exceed_byte_limit() {
   let exact = BTreeMap::from([(1, vec![0; MAX_BYTES - 18])]);
   let bytes = encode(&exact).unwrap();
   assert_eq!(bytes.len(), MAX_BYTES);
   assert_eq!(decode(&bytes), Ok(exact));
   let too_large = BTreeMap::from([(1, vec![0; MAX_BYTES - 18]), (2, vec![])]);
   assert_eq!(encode(&too_large), Err(Error::Limit));
 }
}
