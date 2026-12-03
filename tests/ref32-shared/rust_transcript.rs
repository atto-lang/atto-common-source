// Exercise the exact pinned Rust FixedActorArena host substrate.
// The adapter supplies type/field validation and logical close; those
// are not features of the underlying generic arena itself.
#[allow(dead_code)]
#[path = "actor_arena.rs"]
mod actor_arena;
use actor_arena::{ArenaHandle, FixedActorArena};
use std::io::{self, BufRead, Write};
type Value = (u32, [i64;4]);
const CALLERS: [(u64,u64);3]=[(9,1),(10,1),(9,2)];

fn apply<const N: usize>(
    heap: &mut Option<FixedActorArena<Value,N>>,
    refs: &mut [Option<ArenaHandle>;128],
    p: &[&str],
    arena_id: u64,
) -> String {
    let op=p[0];
    if op=="C" { *heap=None; return "1".into(); }
    let caller:usize=p[2].parse().unwrap();
    let ty:u32=p[3].parse().unwrap();
    let field=op=="R"||op=="W";
    let reg:usize=p[if field {5}else{4}].parse().unwrap();
    let denial=if op=="R" {"0 0"} else {"0"};
    let Some(arena)=heap.as_mut() else {
        if op=="A" {refs[reg]=None;}
        return denial.into();
    };
    let (actor,incarnation)=CALLERS[caller];
    // Numeric context is a fixture for trusted host metadata, not guest authority.
    let context=arena.bind_context(actor,incarnation,arena_id);
    if op=="A" {
        refs[reg]=if ty==0 {None} else {
            context.ok().and_then(|mut ctx|ctx.try_make(||Ok::<_,()>( (ty,[0;4]) )).ok())
        };
        return if refs[reg].is_some() {"1"} else {"0"}.into();
    }
    if context.is_err() || ty==0 { return denial.into(); }
    let Some(handle)=refs[reg] else {return denial.into();};
    let Ok(value)=arena.get(handle) else {return denial.into();};
    if value.0!=ty {return denial.into();}
    if op=="F" {
        assert!(arena.take(handle).is_ok());return "1".into();
    }
    assert!(field);
    let offset:i64=p[4].parse().unwrap();
    if !(0..=24).contains(&offset)||offset%8!=0 {return denial.into();}
    let index=usize::try_from(offset/8).unwrap();
    if op=="R" {return format!("1 {}",value.1[index]);}
    let number:i64=p[6].parse().unwrap();
    arena.get_mut(handle).unwrap().1[index]=number;
    "1".into()
}

fn main() {
    let mut heaps=[
        Some(FixedActorArena::<Value,2>::new(9,1,1).unwrap()),
        Some(FixedActorArena::<Value,2>::new(10,1,2).unwrap()),
        Some(FixedActorArena::<Value,2>::new(9,1,3).unwrap()),
    ];
    let mut single=Some(FixedActorArena::<Value,1>::new(9,1,4).unwrap());
    let mut refs=[None;128];
    let stdin=io::stdin();
    let mut out=io::BufWriter::new(io::stdout().lock());
    for line in stdin.lock().lines(){
        let line=line.unwrap();
        let p:Vec<_>=line.split_whitespace().collect();
        let h:usize=p[1].parse().unwrap();
        let result=if h==3 {apply(&mut single,&mut refs,&p,4)}
            else {apply(&mut heaps[h],&mut refs,&p,h as u64+1)};
        writeln!(out,"{result}").unwrap();
    }
    // Rust's distinct generation domain must admit generation 4096.
    let mut arena=FixedActorArena::<u64,1>::new(9,1,5).unwrap();
    let mut stale=None;
    for generation in 1..=4096 {
        let h=arena.try_insert(generation).unwrap();
        assert_eq!(h.generation(),generation);
        if let Some(old)=stale {assert!(arena.get(old).is_err());}
        assert_eq!(arena.take(h),Ok(generation));
        stale=Some(h);
    }
}
