// Host-only reference verifier; not a guest interpreter or production MIR.
use std::collections::{BTreeMap,BTreeSet};
#[derive(Clone,Copy)]
struct Loan { lo:usize, hi:usize, write:bool }
struct Region { size:usize, generation:u64, loans:BTreeMap<u64,Loan>, used:BTreeSet<u64>, pending:BTreeMap<u64,u64> }
impl Region {
 fn new(size:usize)->Self { Self{size,generation:0,loans:BTreeMap::new(),used:BTreeSet::new(),pending:BTreeMap::new()} }
 fn loan(&mut self,id:u64,l:Loan)->bool {
  if l.lo>l.hi || l.hi>self.size || self.loans.contains_key(&id) || self.loans.values().any(|r| l.lo<l.hi && r.lo<r.hi && l.lo<r.hi && r.lo<l.hi && (l.write||r.write)){return false}
  self.loans.insert(id,l); true
 }
 fn retain(&mut self,op:u64,id:u64)->bool {
  if !self.loans.contains_key(&id)||!self.used.insert(op){return false}
  self.pending.insert(op,id); true
 }
 fn retire(&mut self,g:u64,op:u64)->bool {g==self.generation && self.pending.remove(&op).is_some()}
 fn end(&mut self,id:u64)->bool { !self.pending.values().any(|x|*x==id) && self.loans.remove(&id).is_some() }
 fn recycle(&mut self)->bool {
  if !self.loans.is_empty()||!self.pending.is_empty(){return false}
  let Some(g)=self.generation.checked_add(1) else{return false};
  self.generation=g; self.used.clear(); true
 }
}
#[test] fn disjoint_and_retained(){
 let mut r=Region::new(8);
 assert!(r.loan(1,Loan{lo:0,hi:4,write:true}));
 assert!(r.loan(2,Loan{lo:4,hi:8,write:true}));
 assert!(!r.loan(3,Loan{lo:3,hi:5,write:false}));
 assert!(r.retain(10,1)); assert!(r.retain(11,1));
 assert!(!r.end(1)); assert!(r.retire(0,10)); assert!(!r.end(1));
 assert!(r.retire(0,11)); assert!(!r.retain(10,1)); assert!(r.end(1));
 assert!(!r.recycle()); assert!(r.end(2)); assert!(r.recycle());
 assert!(r.loan(1,Loan{lo:0,hi:4,write:true})); assert!(r.retain(10,1));
 assert!(!r.retire(0,10)); assert!(!r.end(1)); assert!(r.retire(1,10));
}
