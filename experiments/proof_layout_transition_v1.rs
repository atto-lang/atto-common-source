//! MODEL_ONLY: stable declaration IDs across layout changes. A trusted producer
//! must supply complete dependency rows and semantic summary identities.
//! No hash authenticity, artifact admission, or production lowering authority.
use std::collections::{BTreeMap,BTreeSet};
pub type Identity=[u8;32];
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Error { InvalidSnapshot, InvalidBudget, ResultBudget, Resource }
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct Node { pub id:Identity, pub summary:Identity, pub dependencies:Vec<Identity> }
pub struct Snapshot {
    context:Identity,
    nodes:BTreeMap<Identity,Node>,
    reverse:BTreeMap<Identity,Vec<Identity>>,
}
impl Snapshot {
    pub fn new(context:Identity, nodes:Vec<Node>)->Result<Self,Error>{
        if context==[0;32]||nodes.len()>1_000_000{return Err(Error::InvalidSnapshot)}
        let mut entries=BTreeMap::new();
        let mut edges=0usize;
        for node in nodes{
            if node.id==[0;32]||node.summary==[0;32]
                ||node.dependencies.windows(2).any(|w|w[0]>=w[1]){
                return Err(Error::InvalidSnapshot)
            }
            edges=edges.checked_add(node.dependencies.len()).ok_or(Error::InvalidSnapshot)?;
            if edges>16_000_000{return Err(Error::InvalidSnapshot)}
            if entries.insert(node.id,node).is_some(){return Err(Error::InvalidSnapshot)}
        }
        let mut reverse:BTreeMap<Identity,Vec<Identity>>=BTreeMap::new();
        for node in entries.values(){
            for dependency in &node.dependencies{
                if !entries.contains_key(dependency){return Err(Error::InvalidSnapshot)}
                reverse.entry(*dependency).or_default().push(node.id);
            }
        }
        Ok(Self{context,nodes:entries,reverse})
    }
}
#[derive(Debug,PartialEq,Eq)]
pub struct Invalidation {
    /// Old declarations no longer present; remove their old artifacts.
    pub retired:Vec<Identity>,
    /// New or changed declarations and affected surviving dependents.
    pub recheck:Vec<Identity>,
}
/// Stable identities, not positional indices, are compared. Every added or
/// removed declaration is a seed, as is every changed surviving row. Traversal
/// over old reverse edges is sufficient under these complete-seed conditions.
/// Budget covers the total unique invalidated identities, including removals.
/// A denied request returns no partial output. Snapshot construction and
/// ordered-set allocations are not fallible-allocation qualified.
pub fn invalidate(old:&Snapshot,next:&Snapshot,budget:usize)->Result<Invalidation,Error>{
    let union=old.nodes.len()+next.nodes.keys().filter(|id|!old.nodes.contains_key(*id)).count();
    if budget>union{return Err(Error::InvalidBudget)}
    let mut seen=BTreeSet::new();
    let mut work=Vec::new();
    fn visit(id:Identity,seen:&mut BTreeSet<Identity>,work:&mut Vec<Identity>,budget:usize)->Result<(),Error>{
        if seen.contains(&id){return Ok(())}
        if work.len()==budget{return Err(Error::ResultBudget)}
        work.try_reserve(1).map_err(|_|Error::Resource)?;
        seen.insert(id);work.push(id);Ok(())
    }
    for (id,node) in &old.nodes{
        if old.context!=next.context||next.nodes.get(id)!=Some(node){
            visit(*id,&mut seen,&mut work,budget)?;
        }
    }
    for id in next.nodes.keys(){
        if !old.nodes.contains_key(id){visit(*id,&mut seen,&mut work,budget)?;}
    }
    let mut cursor=0;
    while cursor<work.len(){
        let id=work[cursor];cursor+=1;
        if let Some(parents)=old.reverse.get(&id){
            for parent in parents{visit(*parent,&mut seen,&mut work,budget)?;}
        }
    }
    let mut retired=Vec::new();
    let mut recheck=Vec::new();
    for id in seen{
        let dest=if next.nodes.contains_key(&id){&mut recheck}else{&mut retired};
        dest.try_reserve(1).map_err(|_|Error::Resource)?;
        dest.push(id);
    }
    Ok(Invalidation{retired,recheck})
}
#[cfg(test)]
mod tests{
    use super::*;
    fn id(i:u8)->Identity{let mut x=[0;32];x[31]=i+1;x}
    fn snapshot(present:u8,rows:[u8;3],changed:u8,ctx:u8)->Snapshot{
        Snapshot::new(id(10+ctx),(0..3u8).filter(|i|present&(1<<i)!=0).map(|i|Node{
            id:id(i),summary:id(if changed&(1<<i)==0{7}else{8}),
            dependencies:(0..3u8).filter(|j|rows[i as usize]&(1<<j)!=0).map(id).collect()
        }).collect()).unwrap()
    }
    #[test]
    fn exhaustive_layout_transition(){
        let mut graphs=Vec::new();
        for present in 0..8u8{
            let mut pairs=Vec::new();
            for i in 0..3{for j in 0..3{
                if i!=j&&present&(1<<i)!=0&&present&(1<<j)!=0{pairs.push((i,j));}
            }}
            for bits in 0..1usize<<pairs.len(){
                let mut rows=[0u8;3];
                for (k,&(i,j)) in pairs.iter().enumerate(){if bits&(1<<k)!=0{rows[i]|=1<<j;}}
                graphs.push((present,rows));
            }
        }
        let(mut cases,mut accepted,mut denied)=(0,0,0);
        for &(a,ar) in &graphs{for &(b,br) in &graphs{
            let old=snapshot(a,ar,0,0);
            for change in 0..8u8{for ctx in 0..2u8{
                let next=snapshot(b,br,change,ctx);
                let union=a|b;
                let mut expected=(a^b)|(change&a&b);
                if ctx!=0{expected=union;}
                for i in 0..3{if a&b&(1<<i)!=0&&ar[i]!=br[i]{expected|=1<<i;}}
                // Independent union-forward fixed point, not old reverse traversal.
                for _ in 0..3{for i in 0..3{if (ar[i]|br[i])&expected!=0{expected|=1<<i;}}}
                let retired:Vec<_>=(0..3u8).filter(|i|a&!b&(1<<i)!=0).map(id).collect();
                let recheck:Vec<_>=(0..3u8).filter(|i|b&expected&(1<<i)!=0).map(id).collect();
                for budget in 0..=union.count_ones() as usize{
                    let actual=invalidate(&old,&next,budget);
                    if expected.count_ones() as usize>budget{
                        assert_eq!(actual,Err(Error::ResultBudget));denied+=1;
                    }else{
                        assert_eq!(actual,Ok(Invalidation{retired:retired.clone(),recheck:recheck.clone()}));accepted+=1;
                    }
                    cases+=1;
                }
            }}
        }}
        assert_eq!((graphs.len(),cases,accepted,denied),(80,407248,108388,298860));
        println!("LAYOUT_TRANSITION_PASS cases={cases} accepted={accepted} denied={denied}");
    }
    #[test]
    fn identity_shift_and_rejection(){
        let old=snapshot(6,[0,4,0],0,0);
        let next=snapshot(7,[0,4,0],0,0);
        assert_eq!(invalidate(&old,&next,3).unwrap(),Invalidation{retired:vec![],recheck:vec![id(0)]});
        let removed=snapshot(2,[0,0,0],0,0);
        assert_eq!(invalidate(&old,&removed,2).unwrap(),Invalidation{retired:vec![id(2)],recheck:vec![id(1)]});
        assert_eq!(invalidate(&old,&removed,1),Err(Error::ResultBudget));
        assert_eq!(invalidate(&old,&removed,3),Err(Error::InvalidBudget));
        let node=Node{id:id(0),summary:id(7),dependencies:vec![id(1)]};
        assert!(Snapshot::new(id(9),vec![node]).is_err());
        let node=Node{id:id(0),summary:id(7),dependencies:vec![id(0)]};
        let self_loop=Snapshot::new(id(9),vec![node.clone()]).unwrap();
        assert_eq!(invalidate(&self_loop,&self_loop,0).unwrap().recheck,Vec::<Identity>::new());
        assert!(Snapshot::new(id(9),vec![node.clone(),node]).is_err());
    }
}
