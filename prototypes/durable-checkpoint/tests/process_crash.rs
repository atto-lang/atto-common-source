use atto_durable_checkpoint_poc::{Store,manifest::Manifest,ledger::Ledger,digest};
use std::{path::Path,process::Command};
fn manifest(epoch:u64,b:&[u8])->Manifest{
 let h=digest(b);let mut hash=[0;32];for i in 0..32{hash[i]=u8::from_str_radix(&h[i*2..i*2+2],16).unwrap();}
 Manifest{actor:[1;16],schema:[2;32],code:[3;32],epoch,mailbox_cursor:epoch,chunks:vec![hash]}
}
#[test]
fn crash_child(){
 let Ok(root)=std::env::var("ATTO_CRASH_TEST_ROOT") else{return};
 let root=Path::new(&root);let s=Store::open(&root.join("chunks")).unwrap();let mut l=Ledger::open(&root.join("ledger.db")).unwrap();
 let e=l.acquire([1;16]).unwrap();s.put(b"new").unwrap();
 if std::env::var("ATTO_CRASH_TEST_PHASE").unwrap()=="after"{assert!(l.publish(&s,&manifest(e,b"new"),1).unwrap());}
 // Exit without destructors or SQLite connection close.
 std::process::exit(73);
}
#[test]
fn abrupt_exit_before_and_after_publication(){
 for phase in ["before","after"]{
 let d=tempfile::tempdir().unwrap();let s=Store::open(&d.path().join("chunks")).unwrap();let p=d.path().join("ledger.db");
 let mut l=Ledger::open(&p).unwrap();let e=l.acquire([1;16]).unwrap();s.put(b"old").unwrap();assert!(l.publish(&s,&manifest(e,b"old"),0).unwrap());drop(l);
 let status=Command::new(std::env::current_exe().unwrap()).args(["--exact","crash_child","--nocapture"]).env("ATTO_CRASH_TEST_ROOT",d.path()).env("ATTO_CRASH_TEST_PHASE",phase).status().unwrap();
 assert_eq!(status.code(),Some(73));
 let (g,m)=Ledger::open(&p).unwrap().load([1;16]).unwrap().unwrap();
 if phase=="before"{assert_eq!(g,1);assert_eq!(m,manifest(e,b"old"));}else{assert_eq!(g,2);assert_eq!(m,manifest(e+1,b"new"));}
 }
}
