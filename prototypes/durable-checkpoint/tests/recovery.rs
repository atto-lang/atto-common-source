use atto_durable_checkpoint_poc::{Store,manifest::Manifest,ledger::{Ledger,Result},digest};
fn hash(b:&[u8])->[u8;32]{let s=digest(b);let mut a=[0;32];for i in 0..32{a[i]=u8::from_str_radix(&s[i*2..i*2+2],16).unwrap();}a}
#[test]
fn reopen_at_publication_boundaries()->Result<()> {
 let d=tempfile::tempdir()?;let store=Store::open(&d.path().join("chunks"))?;let db=d.path().join("ledger.db");
 let mut l=Ledger::open(&db)?;let actor=[1;16];let epoch=l.acquire(actor)?;
 store.put(b"old")?;
 let old=Manifest{actor,schema:[2;32],code:[3;32],epoch,mailbox_cursor:1,chunks:vec![hash(b"old")]};
 assert!(l.publish(&store,&old,0)?);
 store.put(b"new")?;drop(l);
 let mut l=Ledger::open(&db)?;assert_eq!(l.load(actor)?,Some((1,old)));
 let next=Manifest{actor,schema:[2;32],code:[3;32],epoch,mailbox_cursor:2,chunks:vec![hash(b"new")]};
 assert!(l.publish(&store,&next,1)?);drop(l);
 let mut l=Ledger::open(&db)?;assert_eq!(l.load(actor)?,Some((2,next)));
 let new_epoch=l.acquire(actor)?;
 let stale=Manifest{actor,schema:[2;32],code:[3;32],epoch,mailbox_cursor:3,chunks:vec![hash(b"old")]};
 assert!(!l.publish(&store,&stale,2)?);
 let missing=Manifest{actor,schema:[2;32],code:[3;32],epoch:new_epoch,mailbox_cursor:3,chunks:vec![hash(b"missing")]};
 assert!(l.publish(&store,&missing,2).is_err());assert_eq!(l.load(actor)?.unwrap().0,2);Ok(())
}
