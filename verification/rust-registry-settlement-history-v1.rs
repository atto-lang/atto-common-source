//! HOST_ONLY exact registry observation, including cancellation intent.
#[path="pool_retirement_registry_v1.rs"]
mod registry;
use registry::Registry;
use std::io::{Write,BufWriter};
use std::sync::{Barrier,atomic::{AtomicUsize,Ordering}};
fn observe(order:Option<&[usize]>,out:&mut impl Write){
 let r=Registry::new(1,8,4,8).unwrap();let p=r.register(1,8).unwrap();let h=r.begin_handler().unwrap();
 let mut work=r.launch(&p,&h).unwrap();
 assert!(work.request_cancel().unwrap());assert!(!work.request_cancel().unwrap());
 assert_eq!(r.snapshot().unwrap().io_bytes,8);
 work.run(|b|b[0]=42).unwrap();
 let tick=AtomicUsize::new(0);
 let invoke=|i:usize,w:Option<&mut registry::Work>|{
  let call=tick.fetch_add(1,Ordering::SeqCst);
  let ok=match i{
   0=>r.close().unwrap(),
   1=>{r.finish_handler(&h).unwrap();true},
   2=>{w.unwrap().settle(|b,e|{assert!(e.is_ok());assert_eq!(b[0],42)}).unwrap().unwrap();true},
   3=>r.try_retire().unwrap(),
   _=>unreachable!()
  };
  let ret=tick.fetch_add(1,Ordering::SeqCst);(call,ret,ok)
 };
 let mut obs=[(0,0,false);4];
 if let Some(order)=order{for &i in order{obs[i]=invoke(i,if i==2{Some(&mut work)}else{None});}}
 else {
  let gate=Barrier::new(4);
  std::thread::scope(|s|{
   let a=s.spawn(||{gate.wait();invoke(0,None)});
   let b=s.spawn(||{gate.wait();invoke(1,None)});
   let c=s.spawn(||{gate.wait();invoke(2,Some(&mut work))});
   let d=s.spawn(||{gate.wait();invoke(3,None)});
   obs=[a.join().unwrap(),b.join().unwrap(),c.join().unwrap(),d.join().unwrap()];
  });
 }
 let snap=r.snapshot().unwrap();
 let names=["close","finish","settle","retire"];
 write!(out,"{{\"ops\":[").unwrap();
 for (i,(call,ret,ok)) in obs.iter().enumerate(){
  if i!=0{write!(out,",").unwrap();}
  write!(out,"{{\"op\":\"{}\",\"call\":{},\"return\":{},\"ok\":{}}}",names[i],call,ret,ok).unwrap();
 }
 writeln!(out,"],\"snapshot\":{{\"closed\":{},\"handlers\":{},\"work\":{},\"ioBytes\":{},\"storageBytes\":{},\"retired\":{}}}}}",snap.closed,snap.handlers,snap.work,snap.io_bytes,snap.pools[0].storage_bytes,snap.retired).unwrap();
 assert!(r.try_retire().unwrap());
}
fn perm(p:&mut [usize],at:usize,out:&mut impl Write){
 if at==p.len(){observe(Some(p),out);return}
 for i in at..p.len(){p.swap(at,i);perm(p,at+1,out);p.swap(at,i);}
}
#[test]
fn observed_settlement_history(){
 let path=std::env::var("ATTO_HISTORY_PATH").unwrap();
 let mut out=BufWriter::new(std::fs::File::create(path).unwrap());
 perm(&mut [0,1,2,3],0,&mut out);for _ in 0..128{observe(None,&mut out)}out.flush().unwrap();
}
