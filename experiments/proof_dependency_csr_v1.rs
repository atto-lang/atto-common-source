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
    pub fn revision(old:&[Vec<u32>],next:&[Vec<u32>],edits:&[u8])->Result<Vec<u8>,InvalidGraph>{
        validate(next)?;
        if old.len()!=next.len()||edits.len()!=old.len()||edits.iter().any(|&v|v>1){return Err(InvalidGraph)}
        let index=Self::new(old)?;
        let mut seeds=edits.to_vec();
        for i in 0..old.len(){if old[i]!=next[i]{seeds[i]=1;}}
        index.cone(&seeds)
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
    fn exhaustive_and_wide(){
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
        for bad in [vec![],vec![vec![1]],vec![vec![0,0]],vec![vec![1,0],vec![]]]{
            assert!(ReverseIndex::new(&bad).is_err());
        }
        assert_eq!(index.cone(&[1]),Err(InvalidGraph));
        assert_eq!(ReverseIndex::revision(&[vec![]],&[vec![]],&[2]),Err(InvalidGraph));
        assert_eq!(cases,32768);
        println!("CSR_CONE_PASS exhaustive={cases} seeded=1024 nodes=1000000 first=1000 second=2000");
    }
}
