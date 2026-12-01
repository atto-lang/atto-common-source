#[path="../experiments/incremental_decl_id.rs"]
mod codec;
use codec::{canonical, DeclId};
use std::collections::HashSet;
fn decode(s: &str) -> String {
    let b: Vec<_>=(0..s.len()).step_by(2).map(|i|u8::from_str_radix(&s[i..i+2],16).unwrap()).collect();
    String::from_utf8(b).unwrap()
}
fn seq(s: &str)->Vec<String> {
    if s.is_empty(){vec![]}else{s.split(',').map(decode).collect()}
}
fn main(){
    let data=std::fs::read_to_string(std::env::args().nth(1).unwrap()).unwrap();
    let mut seen=HashSet::new();
    for line in data.lines(){
        let f:Vec<_>=line.split('\t').collect();
        assert_eq!(f.len(),8);
        let (p,s,n)=(decode(f[0]),decode(f[2]),decode(f[5]));
        let (e,o)=(seq(f[3]),seq(f[6]));
        let (er,or):(Vec<_>,Vec<_>)=(e.iter().map(String::as_str).collect(),o.iter().map(String::as_str).collect());
        let id=DeclId{package:&p,scope_kind:f[1],scope:&s,enclosing:&er,kind:f[4],name:&n,overload:&or};
        let bytes=canonical(&id).unwrap();
        let actual=bytes.iter().map(|x|format!("{x:02x}")).collect::<String>();
        assert_eq!(actual,f[7]); assert!(seen.insert(actual));
    }
    assert_eq!(seen.len(),13440);
    let base=||DeclId{package:"workspace:shop",scope_kind:"namespace",scope:"a.b",enclosing:&[],kind:"function",name:"send",overload:&[]};
    for id in [DeclId{scope_kind:"unknown",..base()},DeclId{scope:"a..b",..base()},
        DeclId{scope:"a\n",..base()},DeclId{package:"",..base()},DeclId{name:"x\0y",..base()},
        DeclId{scope_kind:"file",scope:"../a.atto",..base()},DeclId{scope_kind:"file",scope:"/a.atto",..base()},
        DeclId{scope_kind:"file",scope:"x\\a.atto",..base()},DeclId{overload:&[""],..base()},
        DeclId{enclosing:&["a";129],..base()}] {assert!(canonical(&id).is_err());}
    let long="𐐀".repeat(129);assert!(canonical(&DeclId{name:&long,..base()}).is_err());
    let big="a".repeat(4096);let many=vec![big.as_str();128];assert!(canonical(&DeclId{overload:&many,..base()}).is_err());
    for raw in [vec![0xed,0xa0,0x80],vec![0xc0,0x80],vec![0xf4,0x90,0x80,0x80]] {assert!(String::from_utf8(raw).is_err());}
    println!("Rust: {} exact canonical byte matches; 15 invalid controls denied",seen.len());
}
