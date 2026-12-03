#[path = "../contracts/unicode/generated/xid17.rs"]
mod xid;
use xid::{xid_start,xid_continue,START_RANGES,CONTINUE_RANGES};
fn verify(ranges:&[(u32,u32)], lookup:fn(u32)->bool, expected:usize){
    // Test-only allocation: not a guest or classifier allocation claim.
    let mut oracle=vec![false;0x110000];
    for &(a,b) in ranges { for cp in a..=b { oracle[cp as usize]=true; } }
    let mut count=0usize;
    for (cp,want) in oracle.into_iter().enumerate(){
        let actual=lookup(cp as u32);
        assert_eq!(actual,want);
        count+=usize::from(actual);
    }
    assert_eq!(count,expected);
    assert!(!lookup(0x110000));assert!(!lookup(u32::MAX));
}
fn main(){
    assert_eq!(std::mem::size_of_val(&START_RANGES)+std::mem::size_of_val(&CONTINUE_RANGES),11976);
    verify(&START_RANGES,xid_start,145893);
    verify(&CONTINUE_RANGES,xid_continue,149221);
    println!("HOST_ONLY property comparisons=2228224; static range payload=11976 bytes");
}
