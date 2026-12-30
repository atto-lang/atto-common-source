//! Local SQLite publication authority. No distributed fencing claim.
use crate::{chunks::ChunkStore,manifest::Manifest};
use rusqlite::{Connection,TransactionBehavior,params,OptionalExtension};
use std::path::Path;
pub type Result<T> = std::result::Result<T,Box<dyn std::error::Error>>;
pub struct Ledger { db:Connection }
fn checked_root(id: &[u8], epoch: u64, generation: u64, bytes: &[u8]) -> Result<Manifest> {
    let m = Manifest::decode(bytes)?;
    // A later acquisition may leave an older checkpoint, including an inactive fork seed.
    if id != m.actor.as_slice() || m.epoch > epoch || generation == 0
        || (m.epoch == 0 && (generation != 1 || m.mailbox_cursor != 0)) {
        return Err("inconsistent checkpoint root".into());
    }
    Ok(m)
}
#[test]
fn inactive_seed_is_only_the_first_empty_cursor_generation() -> Result<()> {
    let id = [7; 16];
    for cursor in [0, 1, u64::MAX] {
        let bytes = Manifest { actor:id, schema:[2;32], code:[3;32], epoch:0,
            mailbox_cursor:cursor, chunks:vec![] }.encode()?;
        for epoch in [0, 1, 42] {
            for generation in [0, 1, 2, u64::MAX] {
                assert_eq!(checked_root(&id, epoch, generation, &bytes).is_ok(),
                           generation == 1 && cursor == 0);
            }
        }
    }
    Ok(())
}
impl Ledger {
 pub fn open(path:&Path)->Result<Self>{
 let db=Connection::open(path)?;
 db.busy_timeout(std::time::Duration::from_secs(5))?;
 db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS actors(id BLOB PRIMARY KEY, epoch INTEGER NOT NULL, generation INTEGER NOT NULL, manifest BLOB);")?;
 Ok(Self{db})
 }
 /// Local authority advances epoch, invalidating prior publishers.
 pub fn acquire(&mut self,id:[u8;16])->Result<u64>{
 let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate)?;
 tx.execute("INSERT OR IGNORE INTO actors VALUES (?1,0,0,NULL)",params![&id[..]])?;
 let old:i64=tx.query_row("SELECT epoch FROM actors WHERE id=?1",params![&id[..]],|r|r.get(0))?;
 let next=old.checked_add(1).ok_or("epoch overflow")?;
 tx.execute("UPDATE actors SET epoch=?2 WHERE id=?1",params![&id[..],next])?;
 tx.commit()?; Ok(next as u64)
 }
 /// Caller supplies expected generation; chunks must already be durable.
 /// Assumes trusted store with no concurrent chunk deletion.
 pub fn publish(&mut self,store:&impl ChunkStore,m:&Manifest,expected:u64)->Result<bool>{
 if m.epoch == 0 { return Ok(false); }
 let bytes=m.encode()?;
 let epoch=i64::try_from(m.epoch)?; let generation=i64::try_from(expected)?;
 let next=generation.checked_add(1).ok_or("generation overflow")?;
 for c in &m.chunks {let id=c.iter().map(|b|format!("{b:02x}")).collect::<Vec<_>>().join("");store.get_verified(&id)?;}
 let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate)?;
 let n=tx.execute("UPDATE actors SET generation=?4,manifest=?5 WHERE id=?1 AND epoch=?2 AND generation=?3",params![&m.actor[..],epoch,generation,next,bytes])?;
 tx.commit()?; Ok(n==1)
 }

 /// Atomically seed a *new* local actor identity with immutable state chunks.
 ///
 /// The trusted host must validate that this exact source manifest's state is
 /// independently forkable (no embedded linear resources, actor authority,
 /// pending effects, inbox/outbox, or non-forkable capabilities). The callback
 /// is not a compiler proof. It must not reenter this ledger or perform effects.
 /// Both actors must be in the same trusted chunk namespace, without concurrent
 /// reclamation. This does not activate the child, copy a mailbox, or fence hosts.
 /// False means source epoch/generation stale, absent source, or occupied target.
 pub fn fork_data_only(
     &mut self, store: &impl ChunkStore, source: [u8;16],
     source_epoch: u64, source_generation: u64, child: [u8;16],
     authorize: impl FnOnce(&Manifest) -> Result<()>,
 ) -> Result<bool> {
     if source == child || source_epoch == 0 || source_generation == 0 {
         return Err("invalid fork identities or source version".into());
     }
     let epoch = i64::try_from(source_epoch)?;
     let generation = i64::try_from(source_generation)?;
     let tx = self.db.transaction_with_behavior(TransactionBehavior::Immediate)?;
     let row: Option<Vec<u8>> = tx.query_row(
         "SELECT manifest FROM actors WHERE id=?1 AND epoch=?2 AND generation=?3 AND manifest IS NOT NULL",
         params![&source[..], epoch, generation], |r| r.get(0),
     ).optional()?;
     let Some(bytes) = row else { return Ok(false) };
     let occupied: bool = tx.query_row(
         "SELECT EXISTS(SELECT 1 FROM actors WHERE id=?1)", params![&child[..]], |r| r.get(0),
     )?;
     if occupied { return Ok(false) }
     let mut manifest = Manifest::decode(&bytes)?;
     if manifest.actor != source || manifest.epoch != source_epoch {
         return Ok(false);
     }
     authorize(&manifest)?;
     for digest in &manifest.chunks {
         let id = digest.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join("");
         store.get_verified(&id)?;
     }
     manifest.actor = child;
     // Zero is an inactive seed, not an acquired ownership epoch.
     manifest.epoch = 0;
     manifest.mailbox_cursor = 0;
     let seed = manifest.encode()?;
     tx.execute("INSERT INTO actors(id,epoch,generation,manifest) VALUES (?1,0,1,?2)",
         params![&child[..], seed])?;
     tx.commit()?;
     Ok(true)
 }

 /// Inventory of current committed checkpoint roots, including inactive forks.
 /// A single SQLite read snapshot; deliberately NOT a deletion authorization.
 /// Active restore pins, uncommitted uploads, remote replicas and historical
 /// retention are not tracked here. Corrupt rows fail the entire inventory.
 pub fn live_checkpoint_chunks(&self) -> Result<std::collections::BTreeSet<[u8;32]>> {
     let mut stmt = self.db.prepare(
         "SELECT id,epoch,generation,manifest FROM actors WHERE manifest IS NOT NULL OR generation != 0"
     )?;
     let mut rows = stmt.query([])?;
     let mut roots = std::collections::BTreeSet::new();
     while let Some(row) = rows.next()? {
         let id: Vec<u8> = row.get(0)?;
         let epoch = u64::try_from(row.get::<_,i64>(1)?)?;
         let generation = u64::try_from(row.get::<_,i64>(2)?)?;
         let bytes: Vec<u8> = row.get(3)?;
         let m = checked_root(&id, epoch, generation, &bytes)?;
         roots.extend(m.chunks);
     }
     Ok(roots)
 }
 pub fn load(&self,id:[u8;16])->Result<Option<(u64,Manifest)>>{
     let row: Option<(i64, i64, Option<Vec<u8>>)> = self.db.query_row(
         "SELECT epoch,generation,manifest FROM actors WHERE id=?1",
         params![&id[..]], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))
     ).optional()?;
     let Some((epoch, generation, bytes)) = row else { return Ok(None) };
     let epoch = u64::try_from(epoch)?;
     let generation = u64::try_from(generation)?;
     match bytes {
         Some(b) => Ok(Some((generation, checked_root(&id, epoch, generation, &b)?))),
         None if generation == 0 => Ok(None),
         None => Err("missing checkpoint root".into()),
     }

 }
}
#[cfg(test)] mod tests {
 use super::*;
 use crate::Store;
 #[test]
 fn reject_inconsistent_restore_rows() -> Result<()> {
     let d=tempfile::tempdir()?;
     let mut l=Ledger::open(&d.path().join("ledger.db"))?;
     let id=[1u8;16];
     let e=l.acquire(id)?;
     assert_eq!(l.load(id)?,None);
     for (actor, epoch, generation) in [([2u8;16],e,1),(id,e+1,1),(id,e,0)] {
         let m=Manifest{actor,schema:[2;32],code:[3;32],epoch,mailbox_cursor:0,chunks:vec![]};
         l.db.execute("UPDATE actors SET generation=?1,manifest=?2 WHERE id=?3",
                      params![generation,m.encode()?,&id[..]])?;
         assert!(l.load(id).is_err());
         assert!(l.live_checkpoint_chunks().is_err());
     }
     l.db.execute("UPDATE actors SET generation=1,manifest=NULL WHERE id=?1", params![&id[..]])?;
     assert!(l.load(id).is_err());
     assert!(l.live_checkpoint_chunks().is_err());
     Ok(())
 }
 #[test] fn stale_epoch_and_generation_and_reopen()->Result<()>{
 let d=tempfile::tempdir()?;let s=Store::open(&d.path().join("chunks"))?;let p=d.path().join("ledger.db");
 let mut l=Ledger::open(&p)?;let id=[1;16];let e=l.acquire(id)?;
 let mut m=Manifest{actor:id,schema:[2;32],code:[3;32],epoch:e,mailbox_cursor:0,chunks:vec![]};
 assert!(l.publish(&s,&m,0)?);assert!(!l.publish(&s,&m,0)?);
 let e2=l.acquire(id)?;assert!(!l.publish(&s,&m,1)?);m.epoch=e2;
 m.chunks.push([9;32]);assert!(l.publish(&s,&m,1).is_err());m.chunks.clear();
 assert!(l.publish(&s,&m,1)?);drop(l);assert_eq!(Ledger::open(&p)?.load(id)?,Some((2,m)));Ok(())
 }
}

#[cfg(test)]
mod fork_tests {
 use super::*;
 use crate::{Store, chunks};
 fn manifest(s: &Store, id: [u8;16], epoch: u64, state: &[u8]) -> Result<Manifest> {
     let ids = chunks::snapshot(s,state,4)?;
     let chunks = ids.iter().map(|id| {
         let mut digest = [0u8;32];
         for (i,b) in digest.iter_mut().enumerate() {
             *b = u8::from_str_radix(&id[i*2..i*2+2],16).unwrap();
         }
         digest
     }).collect();
     Ok(Manifest{actor:id,schema:[2;32],code:[3;32],epoch,mailbox_cursor:7,chunks})
 }
 #[test]
 fn fork_shares_chunks_but_not_identity_mailbox_or_authority() -> Result<()> {
     let d = tempfile::tempdir()?;
     let s = Store::open(&d.path().join("chunks"))?;
     let p = d.path().join("ledger.db");
     let mut l = Ledger::open(&p)?;
     let parent=[1;16]; let child=[2;16];
     let e = l.acquire(parent)?;
     let original = manifest(&s,parent,e,b"aaaabbbb")?;
     assert!(l.publish(&s,&original,0)?);
     assert!(l.fork_data_only(&s,parent,e,1,child,|m| {
         assert_eq!(m,&original); Ok(())
     })?);
     let (g,seed)=l.load(child)?.unwrap();
     assert_eq!(g,1); assert_eq!(seed.actor,child);
     assert_eq!(seed.epoch,0); assert_eq!(seed.mailbox_cursor,0);
     assert_eq!(seed.chunks,original.chunks);
     assert_eq!(l.live_checkpoint_chunks()?.len(),2);
     assert!(!l.publish(&s,&seed,1)?);
     let ce=l.acquire(child)?;
     assert_eq!(ce,1);
     assert_eq!(l.load(child)?,Some((1,seed)));
     let changed=manifest(&s,child,ce,b"aaaaxxxx")?;
     assert!(l.publish(&s,&changed,1)?);
     assert_eq!(changed.chunks[0],original.chunks[0]);
     assert_ne!(changed.chunks[1],original.chunks[1]);
     assert_eq!(l.live_checkpoint_chunks()?.len(),3);
     drop(l);
     let l=Ledger::open(&p)?;
     assert_eq!(l.live_checkpoint_chunks()?.len(),3);
     assert_eq!(l.load(parent)?,Some((1,original)));
     assert_eq!(l.load(child)?,Some((2,changed)));
     Ok(())
 }
 #[test]
 fn fork_rejects_conflicts_missing_chunks_and_unapproved_state() -> Result<()> {
     let d=tempfile::tempdir()?;
     let s=Store::open(&d.path().join("chunks"))?;
     let mut l=Ledger::open(&d.path().join("ledger.db"))?;
     let parent=[1;16]; let child=[2;16]; let occupied=[3;16];
     let e=l.acquire(parent)?;
     let original=manifest(&s,parent,e,b"aaaabbbb")?;
     assert!(l.publish(&s,&original,0)?);
     assert!(l.fork_data_only(&s,parent,e,1,parent,|_|Ok(())).is_err());
     assert!(!l.fork_data_only(&s,parent,e,2,child,|_|Ok(()))?);
     l.acquire(occupied)?;
     assert!(!l.fork_data_only(&s,parent,e,1,occupied,|_|Ok(()))?);
     assert!(l.fork_data_only(&s,parent,e,1,child,|_|Err("state contains authority".into())).is_err());
     assert_eq!(l.load(child)?,None);
     let next=l.acquire(parent)?;
     assert!(!l.fork_data_only(&s,parent,e,1,child,|_|Ok(()))?);
     assert!(!l.fork_data_only(&s,parent,next,1,child,|_|Ok(()))?);
     let newer=manifest(&s,parent,next,b"aaaabbbb")?;
     assert!(l.publish(&s,&newer,1)?);
     std::fs::remove_file(d.path().join("chunks").join(crate::digest(b"bbbb")))?;
     assert!(l.fork_data_only(&s,parent,next,2,child,|_|Ok(())).is_err());
     assert_eq!(l.load(child)?,None);
     Ok(())
 }
}
