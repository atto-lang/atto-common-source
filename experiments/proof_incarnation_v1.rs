//! MODEL_ONLY: declaration identity continuity, not proof or artifact admission.
//! Scope allocation and stable identity authenticity are external requirements.
use std::collections::BTreeMap;
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct Token { scope:u64, id:u32, incarnation:u64 }
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum Error { Stale, Invalid, Exhausted }
pub struct Ledger { scope:u64, revision:u64, limit:u64, live:BTreeMap<u32,u64> }
impl Ledger {
    pub fn new(scope:u64,limit:u64)->Result<Self,Error>{
        if scope==0||limit==0{return Err(Error::Invalid)}
        Ok(Self{scope,revision:0,limit,live:BTreeMap::new()})
    }
    pub fn revision(&self)->u64{self.revision}
    pub fn advance(&mut self,expected:u64,next:&[u32])->Result<(),Error>{
        if expected!=self.revision{return Err(Error::Stale)}
        if next.len()>1_000_000||next.first()==Some(&0)||next.windows(2).any(|w|w[0]>=w[1]){
            return Err(Error::Invalid)
        }
        if self.revision==self.limit{return Err(Error::Exhausted)}
        let fresh=self.revision+1;
        let staged=next.iter().map(|&id|(id,self.live.get(&id).copied().unwrap_or(fresh))).collect();
        // Ordered-map allocation is not fallible-qualified; publication occurs only after construction.
        self.live=staged;
        self.revision=fresh;
        Ok(())
    }
    pub fn token(&self,id:u32)->Option<Token>{
        self.live.get(&id).map(|&incarnation|Token{scope:self.scope,id,incarnation})
    }
    pub fn matches(&self,t:Token)->bool{
        t.scope==self.scope&&self.live.get(&t.id)==Some(&t.incarnation)
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn ids(mask:u32)->Vec<u32>{(1..=3).filter(|i|mask&(1<<(*i-1))!=0).collect()}
    #[test]
    fn exhaustive_histories(){
        let(mut histories,mut transitions,mut checks)=(0,0,0);
        for code in 0..(1u32<<15){
            let mut ledger=Ledger::new(1,5).unwrap();
            let mut saved=Vec::new();let mut oracle=[0u64;4];let mut prev=0;
            for step in 1..=5u64{
                let mask=(code>>(3*(step-1)))&7;
                assert_eq!(ledger.advance(step-1,&ids(mask)),Ok(()));transitions+=1;
                for i in 1..=3u32{
                    let bit=1<<(i-1);
                    if mask&bit==0{oracle[i as usize]=0;}
                    else if prev&bit==0{oracle[i as usize]=step;}
                    let t=ledger.token(i);
                    assert_eq!(t.map(|t|t.incarnation).unwrap_or(0),oracle[i as usize]);
                    saved.push(t);
                }
                for t in &saved{
                    let actual=t.is_some_and(|t|ledger.matches(t));
                    let expected=t.is_some_and(|t|t.incarnation==oracle[t.id as usize]);
                    assert_eq!(actual,expected);checks+=1;
                }
                assert_eq!(ledger.advance(step-1,&ids(mask)),Err(Error::Stale));
                for bad in [&[1,1][..],&[2,1][..],&[0][..]]{
                    assert_eq!(ledger.advance(step,bad),Err(Error::Invalid));
                }
                assert_eq!(ledger.revision(),step);
                for i in 1..=3u32{assert_eq!(ledger.token(i).map(|t|t.incarnation).unwrap_or(0),oracle[i as usize]);}
                prev=mask;
            }
            assert_eq!(ledger.advance(5,&[]),Err(Error::Exhausted));
            assert_eq!(ledger.revision(),5);
            for i in 1..=3u32{assert_eq!(ledger.token(i).map(|t|t.incarnation).unwrap_or(0),oracle[i as usize]);}
            histories+=1;
        }
        let mut a=Ledger::new(10,u64::MAX).unwrap();let mut b=Ledger::new(11,u64::MAX).unwrap();
        a.advance(0,&[1]).unwrap();b.advance(0,&[1]).unwrap();
        let old=a.token(1).unwrap();assert!(!b.matches(old));
        a.advance(1,&[]).unwrap();assert!(!a.matches(old));
        a.advance(2,&[1]).unwrap();assert!(!a.matches(old));assert!(a.matches(a.token(1).unwrap()));
        assert_eq!((histories,transitions,checks),(32768,163840,1474560));
        println!("INCARNATION_PASS histories={histories} transitions={transitions} token_checks={checks}");
    }
}
