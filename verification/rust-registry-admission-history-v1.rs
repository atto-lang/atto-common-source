//! HOST_ONLY actual registry observation. Compile alongside exact backend source.
#[path = "pool_retirement_registry_v1.rs"]
mod registry;
use registry::{Error,Registry,Work};
use std::sync::{Barrier,atomic::{AtomicUsize,Ordering}};
use std::io::{Write,BufWriter};

fn observe(order:Option<&[usize]>,out:&mut impl Write){
    let r=Registry::new(2,16,4,8).unwrap();
    let p=r.register(1,8).unwrap();let h=r.begin_handler().unwrap();
    let tick=AtomicUsize::new(0);
    let invoke=|i:usize|{
        let call=tick.fetch_add(1,Ordering::SeqCst);
        let mut work=None;
        let ok=match i{
            0=>match r.register(1,8){Ok(_)=>true,Err(Error::Closed)=>false,Err(e)=>panic!("register {e:?}")},
            3=>r.close().unwrap(),
            _=>match r.launch(&p,&h){Ok(w)=>{work=Some(w);true},Err(Error::Closed|Error::Full)=>false,Err(e)=>panic!("launch {e:?}")}
        };
        let ret=tick.fetch_add(1,Ordering::SeqCst);
        (call,ret,ok,work)
    };
    let mut obs:[Option<(usize,usize,bool,Option<Work>)>;4]=std::array::from_fn(|_|None);
    if let Some(order)=order{
        for &i in order{obs[i]=Some(invoke(i));}
    }else{
        let gate=Barrier::new(4);
        std::thread::scope(|s|{
            let tasks:Vec<_>=(0..4).map(|i|{let gate=&gate;let invoke=&invoke;s.spawn(move||{gate.wait();invoke(i)})}).collect();
            for (i,t) in tasks.into_iter().enumerate(){obs[i]=Some(t.join().unwrap());}
        });
    }
    let snap=r.snapshot().unwrap();
    let names=["register","launch0","launch1","close"];
    write!(out,"{{\"ops\":[").unwrap();
    for (i,o) in obs.iter().enumerate(){
        let (call,ret,ok,_)=o.as_ref().unwrap();
        if i!=0{write!(out,",").unwrap();}
        write!(out,"{{\"op\":\"{}\",\"call\":{},\"return\":{},\"ok\":{}}}",names[i],call,ret,ok).unwrap();
    }
    writeln!(out,"],\"snapshot\":{{\"closed\":{},\"registered\":{},\"active\":{},\"bytes\":{}}}}}",snap.closed,snap.pools.len(),snap.pools[0].leased,snap.io_bytes).unwrap();
    for o in obs.iter_mut(){if let Some(w)=o.as_mut().unwrap().3.as_mut(){w.run(|_|{}).unwrap();w.settle(|_,e|assert!(e.is_ok())).unwrap().unwrap();}}
    r.finish_handler(&h).unwrap();assert!(r.try_retire().unwrap());
}
fn permutations(p:&mut [usize],at:usize,out:&mut impl Write){
    if at==p.len(){observe(Some(p),out);return}
    for i in at..p.len(){p.swap(at,i);permutations(p,at+1,out);p.swap(at,i);}
}
#[test]
fn observed_registry_admission(){
    let path=std::env::var("ATTO_HISTORY_PATH").unwrap();
    let mut out=BufWriter::new(std::fs::File::create(path).unwrap());
    permutations(&mut [0,1,2,3],0,&mut out);
    for _ in 0..128{observe(None,&mut out)}
    out.flush().unwrap();
}
