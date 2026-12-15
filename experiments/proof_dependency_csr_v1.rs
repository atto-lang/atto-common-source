//! MODEL_ONLY: fixed dense identities and complete trusted direct-change seeds.
//! No compiler reuse authority or concurrent revision publication.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidGraph;
pub struct ReverseIndex { offsets:Vec<usize>, parents:Vec<u32> }
fn validate(rows:&[Vec<u32>])->Result<(),InvalidGraph>{
    if rows.is_empty()||rows.len()>1_000_000{return Err(InvalidGraph)}
    let mut edges=0usize;
    for row in rows{
        edges=edges.checked_add(row.len()).ok_or(InvalidGraph)?;
        if edges>16_000_000||row.iter().any(|&v|v as usize>=rows.len())
            ||row.windows(2).any(|w|w[0]>=w[1]){return Err(InvalidGraph)}
    }
    Ok(())
}
impl ReverseIndex{
    pub fn new(rows:&[Vec<u32>])->Result<Self,InvalidGraph>{
        validate(rows)?;
        let mut offsets=vec![0usize;rows.len()+1];
        for row in rows{for &v in row{offsets[v as usize+1]+=1;}}
        for i in 1..offsets.len(){offsets[i]+=offsets[i-1];}
        let mut parents=vec![0u32;*offsets.last().unwrap()];
        let mut cursor=offsets.clone();
        for (i,row) in rows.iter().enumerate(){for &v in row{
            let v=v as usize;parents[cursor[v]]=i as u32;cursor[v]+=1;
        }}
        Ok(Self{offsets,parents})
    }
    /// Seeds must include all changed direct summaries and outgoing rows.
    pub fn cone(&self,seeds:&[u8])->Result<Vec<u8>,InvalidGraph>{
        if seeds.len()+1!=self.offsets.len()||seeds.iter().any(|&v|v>1){return Err(InvalidGraph)}
        let mut seen=seeds.to_vec();
        let mut work:Vec<u32>=seeds.iter().enumerate().filter(|&(_,v)|*v==1).map(|(i,_)|i as u32).collect();
        let mut cursor=0;
        while cursor<work.len(){
            let v=work[cursor] as usize;cursor+=1;
            for &u in &self.parents[self.offsets[v]..self.offsets[v+1]]{
                if seen[u as usize]==0{seen[u as usize]=1;work.push(u);}
            }
        }
        Ok(seen)
    }
    /// Sparse requests avoid dense initialization and output. The caller must
    /// bind this index to the correct old revision and seed all changed rows.
    /// Duplicate seeds are idempotent; the result is sorted and unique.
    pub fn sparse_cone(&self,seeds:&[u32])->Result<Vec<u32>,InvalidGraph>{
        let n=self.offsets.len()-1;
        if seeds.len()>n||seeds.iter().any(|&v|v as usize>=n){return Err(InvalidGraph)}
        let mut seen=std::collections::BTreeSet::new();
        let mut work=Vec::new();
        for &v in seeds{if seen.insert(v){work.push(v);}}
        let mut cursor=0;
        while cursor<work.len(){
            let v=work[cursor] as usize;cursor+=1;
            for &u in &self.parents[self.offsets[v]..self.offsets[v+1]]{
                if seen.insert(u){work.push(u);}
            }
        }
        Ok(seen.into_iter().collect())
    }
    pub fn revision(old:&[Vec<u32>],next:&[Vec<u32>],edits:&[u8])->Result<Vec<u8>,InvalidGraph>{
        validate(next)?;
        if old.len()!=next.len()||edits.len()!=old.len()||edits.iter().any(|&v|v>1){return Err(InvalidGraph)}
        let index=Self::new(old)?;
        let mut seeds=edits.to_vec();
        for i in 0..old.len(){if old[i]!=next[i]{seeds[i]=1;}}
        index.cone(&seeds)
    }
}
/// MODEL_ONLY: exclusive reusable scratch bound to one immutable index by
/// a Rust borrow. No serialized revision identity or artifact authority.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StampError { InvalidInput, ResultBudget, Resource }

pub struct Stamped<'a> {
    index: &'a ReverseIndex,
    marks: Vec<u32>,
    epoch: u32,
    limit: u32,
}

impl<'a> Stamped<'a> {
    pub fn new(index: &'a ReverseIndex, limit:u32)->Result<Self,StampError>{
        if limit==0{return Err(StampError::InvalidInput)}
        let n=index.offsets.len()-1;
        let mut marks=Vec::new();
        marks.try_reserve_exact(n).map_err(|_|StampError::Resource)?;
        marks.resize(n,0);
        Ok(Self{index,marks,epoch:0,limit})
    }

    /// Full seed validation precedes all scratch mutation. A failed query
    /// consumes its epoch; the next query cannot observe its partial marks.
    /// The result budget bounds work-list growth, not the reusable marks.
    pub fn cone(&mut self,seeds:&[u32],max_results:usize)->Result<Vec<u32>,StampError>{
        let n=self.marks.len();
        if seeds.len()>n||max_results>n||seeds.iter().any(|&v|v as usize>=n){
            return Err(StampError::InvalidInput)
        }
        if seeds.is_empty(){return Ok(Vec::new())}
        if self.epoch==self.limit{self.marks.fill(0);self.epoch=0;}
        self.epoch+=1;
        let mut work=Vec::<u32>::new();
        let index=self.index;
        let epoch=self.epoch;
        let mut visit=|v:u32,work:&mut Vec<u32>|->Result<(),StampError>{
            let mark=&mut self.marks[v as usize];
            if *mark==epoch{return Ok(())}
            if work.len()==max_results{return Err(StampError::ResultBudget)}
            work.try_reserve(1).map_err(|_|StampError::Resource)?;
            work.push(v);
            *mark=epoch;
            Ok(())
        };
        for &v in seeds{visit(v,&mut work)?;}
        let mut i=0;
        while i<work.len(){
            let v=work[i] as usize;i+=1;
            for &u in &index.parents[index.offsets[v]..index.offsets[v+1]]{
                visit(u,&mut work)?;
            }
        }
        work.sort_unstable();
        Ok(work)
    }
}
/// MODEL_ONLY: trusted snapshot producer supplies complete immutable rows,
/// stable sorted unique node IDs and semantic summary identities. This does
/// not authenticate digests or authorize artifact reuse.
pub type Identity = [u8;32];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RevisionError { InvalidSnapshot, LayoutChanged, Traversal(StampError) }

pub struct RevisionGraph {
    context: Identity,
    ids: Vec<Identity>,
    summaries: Vec<Identity>,
    rows: Vec<Vec<u32>>,
    index: ReverseIndex,
}

impl RevisionGraph {
    pub fn new(context:Identity,ids:Vec<Identity>,summaries:Vec<Identity>,
        rows:Vec<Vec<u32>>)->Result<Self,RevisionError>{
        if context==[0;32]||ids.len()!=rows.len()||summaries.len()!=rows.len()
            ||ids.iter().chain(&summaries).any(|v|*v==[0;32])
            ||ids.windows(2).any(|w|w[0]>=w[1]){
            return Err(RevisionError::InvalidSnapshot)
        }
        let index=ReverseIndex::new(&rows).map_err(|_|RevisionError::InvalidSnapshot)?;
        Ok(Self{context,ids,summaries,rows,index})
    }
    pub fn traversal(&self,epoch_limit:u32)->Result<RevisionTraversal<'_>,RevisionError>{
        let scratch=Stamped::new(&self.index,epoch_limit).map_err(RevisionError::Traversal)?;
        Ok(RevisionTraversal{old:self,scratch})
    }
}

/// Scratch and old graph share the same lifetime; callers cannot supply a
/// different old index or an incomplete externally provided seed list.
pub struct RevisionTraversal<'a> {
    old: &'a RevisionGraph,
    scratch: Stamped<'a>,
}
impl RevisionTraversal<'_>{
    /// LayoutChanged requires full invalidation by the caller; it is not
    /// an empty cone. Context changes seed all nodes. Comparing snapshots
    /// is O(V+E), separate from the sparse traversal cost.
    pub fn invalidate_against(&mut self,next:&RevisionGraph,max_results:usize)
        ->Result<Vec<u32>,RevisionError>{
        if self.old.ids!=next.ids{return Err(RevisionError::LayoutChanged)}
        let n=self.old.ids.len();
        if max_results>n{return Err(RevisionError::Traversal(StampError::InvalidInput))}
        let mut seeds=Vec::new();
        for i in 0..n{
            if self.old.context!=next.context||self.old.summaries[i]!=next.summaries[i]
                ||self.old.rows[i]!=next.rows[i]{
                if seeds.len()==max_results{return Err(RevisionError::Traversal(StampError::ResultBudget))}
                seeds.try_reserve(1).map_err(|_|RevisionError::Traversal(StampError::Resource))?;
                seeds.push(i as u32);
            }
        }
        self.scratch.cone(&seeds,max_results).map_err(RevisionError::Traversal)
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn graph(bits:u32)->Vec<Vec<u32>>{
        let mut rows=vec![vec![];3];let mut k=0;
        for (i,row) in rows.iter_mut().enumerate(){for j in 0..3{
            if i!=j{if bits&(1<<k)!=0{row.push(j as u32);}k+=1;}
        }}
        rows
    }
    fn oracle(old:&[Vec<u32>],next:&[Vec<u32>],mut m:Vec<u8>)->Vec<u8>{
        for i in 0..m.len(){if old[i]!=next[i]{m[i]=1;}}
        loop{
            let prior=m.clone();
            for i in 0..m.len(){if old[i].iter().chain(&next[i]).any(|&v|prior[v as usize]==1){m[i]=1;}}
            if m==prior{return m}
        }
    }
    #[test]
    fn stamped_exhaustion_and_failure_recovery(){
        let mut comparisons=0;
        for bits in 0..512u32{
            let mut rows=vec![vec![];3];
            for (i,row) in rows.iter_mut().enumerate(){for j in 0..3{
                if bits&(1<<(3*i+j))!=0{row.push(j as u32);}
            }}
            let index=ReverseIndex::new(&rows).unwrap();
            for limit in [1,2,3,u32::MAX]{
                let mut scratch=Stamped::new(&index,limit).unwrap();
                for _ in 0..8{
                    for mask in 0..8u32{
                        let seeds:Vec<u32>=(0..3).filter(|&i|mask&(1<<i)!=0).collect();
                        let expected=index.sparse_cone(&seeds).unwrap();
                        for budget in 0..=3{
                            let result=scratch.cone(&seeds,budget);
                            if expected.len()>budget{assert_eq!(result,Err(StampError::ResultBudget));}
                            else{assert_eq!(result,Ok(expected.clone()));}
                            comparisons+=1;
                            let epoch=scratch.epoch;let marks=scratch.marks.clone();
                            assert_eq!(scratch.cone(&[0,3],3),Err(StampError::InvalidInput));
                            assert_eq!(scratch.epoch,epoch);assert_eq!(scratch.marks,marks);
                        }
                        assert_eq!(scratch.cone(&seeds,3),Ok(expected));
                        comparisons+=1;
                    }
                }
                assert_eq!(scratch.cone(&[1,1],3),index.sparse_cone(&[1]).map_err(|_|StampError::InvalidInput));
            }
        }
        assert_eq!(comparisons,655360);
        println!("RUST_STAMP_BUDGET_PASS comparisons={comparisons}");
    }
    #[test]
    fn revision_bound_invalidation(){
        let ids=vec![[1;32],[2;32],[3;32]];
        let old_summaries=vec![[7;32];3];
        let mut cases=0;
        for a in 0..64{
            let rows=graph(a);
            let old=RevisionGraph::new([9;32],ids.clone(),old_summaries.clone(),rows.clone()).unwrap();
            let mut scratch=old.traversal(2).unwrap();
            for b in 0..64{
                let next_rows=graph(b);
                for edit in 0..8u32{
                    let mut summaries=old_summaries.clone();
                    let mut direct=vec![0;3];
                    for (i,value) in summaries.iter_mut().enumerate(){
                        if edit&(1<<i)!=0{*value=[8;32];direct[i]=1;}
                    }
                    let next=RevisionGraph::new([9;32],ids.clone(),summaries,next_rows.clone()).unwrap();
                    let expected:Vec<u32>=oracle(&rows,&next_rows,direct).into_iter().enumerate()
                        .filter(|&(_,v)|v==1).map(|(i,_)|i as u32).collect();
                    for budget in 0..=3{
                        let actual=scratch.invalidate_against(&next,budget);
                        if budget<expected.len(){
                            assert_eq!(actual,Err(RevisionError::Traversal(StampError::ResultBudget)));
                        }else{assert_eq!(actual,Ok(expected.clone()));}
                        cases+=1;
                    }
                }
            }
            let context=RevisionGraph::new([10;32],ids.clone(),old_summaries.clone(),rows.clone()).unwrap();
            assert_eq!(scratch.invalidate_against(&context,3),Ok(vec![0,1,2]));
            let changed=RevisionGraph::new([9;32],vec![[1;32],[2;32],[4;32]],old_summaries.clone(),rows.clone()).unwrap();
            assert_eq!(scratch.invalidate_against(&changed,3),Err(RevisionError::LayoutChanged));
            assert_eq!(scratch.invalidate_against(&old,3),Ok(vec![]));
        }
        assert!(RevisionGraph::new([0;32],ids.clone(),old_summaries.clone(),graph(0)).is_err());
        assert!(RevisionGraph::new([9;32],vec![[1;32];3],old_summaries.clone(),graph(0)).is_err());
        assert!(RevisionGraph::new([9;32],ids.clone(),vec![[0;32];3],graph(0)).is_err());
        assert!(RevisionGraph::new([9;32],ids,old_summaries,vec![vec![3],vec![],vec![]]).is_err());
        assert_eq!(cases,131072);
        println!("REVISION_BOUND_PASS comparisons={cases}");
    }
    #[test]
    fn exhaustive_and_wide(){
        let mut sparse_cases=0;
        for a in 0..64{
            let rows=graph(a);let index=ReverseIndex::new(&rows).unwrap();
            for len in 0..=3{
                for code in 0..3u32.pow(len){
                    let mut x=code;let mut seeds=Vec::new();let mut dense=vec![0;3];
                    for _ in 0..len{let v=x%3;x/=3;seeds.push(v);dense[v as usize]=1;}
                    let expected:Vec<u32>=oracle(&rows,&rows,dense).into_iter().enumerate()
                        .filter(|&(_,v)|v==1).map(|(i,_)|i as u32).collect();
                    assert_eq!(index.sparse_cone(&seeds).unwrap(),expected);
                    sparse_cases+=1;
                }
            }
        }
        assert_eq!(sparse_cases,2560);
        let mut cases=0;
        for a in 0..64{for b in 0..64{for e in 0..8{
            let(old,next)=(graph(a),graph(b));
            let edits:Vec<u8>=(0..3).map(|i|(e>>i)&1).collect();
            assert_eq!(ReverseIndex::revision(&old,&next,&edits).unwrap(),oracle(&old,&next,edits));
            cases+=1;
        }}}
        let mut seed=0x37b3_9d17_d21c_34b1u64;
        let mut rng=||{seed^=seed<<13;seed^=seed>>7;seed^=seed<<17;seed};
        for trial in 0..1024{
            let n=1+trial%256;
            let mut old=vec![vec![];n];
            for row in &mut old{for j in 0..n{if rng()%97==0{row.push(j as u32);}}}
            let mut next=old.clone();let mut edits=vec![0;n];edits[(rng()%n as u64)as usize]=1;
            for _ in 0..4{
                let row=&mut next[(rng()%n as u64)as usize];let v=(rng()%n as u64)as u32;
                match row.binary_search(&v){Ok(i)=>{row.remove(i);},Err(i)=>row.insert(i,v)}
            }
            assert_eq!(ReverseIndex::revision(&old,&next,&edits).unwrap(),oracle(&old,&next,edits));
        }
        let n=1_000_000;let mut chain=vec![vec![];n];
        for (i,row) in chain.iter_mut().enumerate(){if i%1000!=999{row.push((i+1)as u32);}}
        let index=ReverseIndex::new(&chain).unwrap();let mut edits=vec![0;n];edits[999]=1;
        assert_eq!(index.cone(&edits).unwrap().iter().filter(|&&v|v==1).count(),1000);
        edits[1999]=1;
        assert_eq!(index.cone(&edits).unwrap().iter().filter(|&&v|v==1).count(),2000);
        let mut sparse_nodes=0usize;
        for group in 0u32..1000{
            let ids=index.sparse_cone(&[group*1000+999]).unwrap();
            assert_eq!(ids.len(),1000);
            assert!(ids.iter().copied().eq(group*1000..group*1000+1000));
            sparse_nodes+=ids.len();
        }
        assert_eq!(index.sparse_cone(&[]).unwrap(),Vec::<u32>::new());
        assert_eq!(index.sparse_cone(&[1999,999,999]).unwrap().len(),2000);
        assert_eq!(index.sparse_cone(&[999,n as u32]),Err(InvalidGraph));
        assert_eq!(ReverseIndex::new(&[vec![]]).unwrap().sparse_cone(&[0,0]),Err(InvalidGraph));
        assert_eq!(index.sparse_cone(&[999]).unwrap().len(),1000);
        assert_eq!(sparse_nodes,1_000_000);
        println!("SPARSE_CONE_PASS exhaustive={sparse_cases} million_queries=1000 returned={sparse_nodes}");
        for bad in [vec![],vec![vec![1]],vec![vec![0,0]],vec![vec![1,0],vec![]]]{
            assert!(ReverseIndex::new(&bad).is_err());
        }
        assert_eq!(index.cone(&[1]),Err(InvalidGraph));
        assert_eq!(ReverseIndex::revision(&[vec![]],&[vec![]],&[2]),Err(InvalidGraph));
        assert_eq!(cases,32768);
        println!("CSR_CONE_PASS exhaustive={cases} seeded=1024 nodes=1000000 first=1000 second=2000");
    }
}
