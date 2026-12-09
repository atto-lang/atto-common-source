//! MODEL_ONLY: bounded graph invalidation, fixed node identities across revisions.
//! Direct changes include all authenticated summary changes; changed edge owners
//! are always seeded. No receipt admission, artifact reuse or concurrent proof.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error { InvalidGraph }

pub fn invalidated(old: &[u64], next: &[u64], mut changed: u64) -> Result<u64, Error> {
    let n = old.len();
    if n == 0 || n > 64 || next.len() != n { return Err(Error::InvalidGraph); }
    let valid = u64::MAX >> (64 - n);
    if changed & !valid != 0 { return Err(Error::InvalidGraph); }
    // Any path using a changed edge first reaches a seeded owner via old edges.
    // Thus the old reverse graph suffices; still validate both graphs.
    let mut reverse = [0u64; 64];
    for i in 0..n {
        if (old[i] | next[i]) & !valid != 0 { return Err(Error::InvalidGraph); }
        let mut edges = old[i];
        if old[i] != next[i] { changed |= 1u64 << i; }
        while edges != 0 {
            let j = edges.trailing_zeros() as usize;
            edges &= edges - 1;
            reverse[j] |= 1u64 << i;
        }
    }
    let (mut seen, mut pending) = (changed, changed);
    while pending != 0 {
        let j = pending.trailing_zeros() as usize;
        pending &= pending - 1;
        let fresh = reverse[j] & !seen;
        seen |= fresh;
        pending |= fresh;
    }
    Ok(seen)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn graph(bits: u32) -> [u64; 3] {
        let mut r = [0;3];
        let mut k=0;
        for i in 0..3 { for j in 0..3 {
            if i != j {
                if bits & (1 << k) != 0 { r[i] |= 1u64 << j; }
                k+=1;
            }
        }}
        r
    }
    fn closure(mut r: [u64;3]) -> [u64;3] {
        for (i,row) in r.iter_mut().enumerate() { *row |= 1u64 << i; }
        for k in 0..3 { for i in 0..3 {
            if r[i] & (1u64 << k) != 0 { r[i] |= r[k]; }
        }}
        r
    }
    #[test]
    fn exhaustive_graph_revision_oracle() {
        let (mut cases,mut total,mut old_only_mismatch,mut omit_edges_mismatch)=(0,0,0,0);
        for a in 0..64 { for b in 0..64 {
            let (old,next)=(graph(a),graph(b));
            let (o,n)=(closure(old),closure(next));
            for edit in 0u64..8 {
                let mut seeds=edit;
                for i in 0..3 { if old[i]!=next[i] { seeds|=1u64<<i; } }
                let (mut expected,mut old_only,mut omit)=(0,0,0);
                for i in 0..3 {
                    if (o[i]|n[i])&seeds!=0 { expected|=1u64<<i; }
                    if o[i]&edit!=0 { old_only|=1u64<<i; }
                    if (o[i]|n[i])&edit!=0 { omit|=1u64<<i; }
                }
                let actual=invalidated(&old,&next,edit).unwrap();
                assert_eq!(actual,expected);
                total+=actual.count_ones();
                cases+=1;
                old_only_mismatch+=u32::from(old_only!=expected);
                omit_edges_mismatch+=u32::from(omit!=expected);
            }
        }}
        assert_eq!((cases,total,old_only_mismatch,omit_edges_mismatch),(32768,94752,11520,5376));
        println!("PROOF_CONE_PASS cases={cases} invalidated={total} old_only_mismatch={old_only_mismatch} omit_edges_mismatch={omit_edges_mismatch}");
    }
    #[test]
    fn seeded_wide_graph_union_oracle() {
        let mut seed=0x37b3_9d17_d21c_34b1u64;
        let mut rng=||{seed^=seed<<13;seed^=seed>>7;seed^=seed<<17;seed};
        let (mut retained,mut changed_rows)=(0usize,0usize);
        for trial in 0..4096 {
            let n=1+trial%64;
            let mut old=[0u64;64];
            for row in old.iter_mut().take(n) {
                for j in 0..n {
                    if rng() % (if trial%4==0 {3} else {31}) == 0 {*row|=1u64<<j;}
                }
            }
            let mut next=old;
            let edits=1u64<<(rng()%(n as u64));
            for _ in 0..trial%5 {
                let i=(rng()%(n as u64)) as usize;
                let j=rng()%(n as u64);
                next[i]^=1u64<<j;
            }
            let mut seeds=edits;
            let mut reach=[0u64;64];
            for i in 0..n {
                reach[i]=old[i]|next[i]|(1u64<<i);
                if old[i]!=next[i]{seeds|=1u64<<i;changed_rows+=1;}
            }
            for k in 0..n {for i in 0..n {
                if reach[i]&(1u64<<k)!=0 {reach[i]|=reach[k];}
            }}
            let expected=(0..n).filter(|&i|reach[i]&seeds!=0)
                .fold(0u64,|m,i|m|(1u64<<i));
            let actual=invalidated(&old[..n],&next[..n],edits).unwrap();
            assert_eq!(actual,expected);
            retained+=n-actual.count_ones() as usize;
        }
        assert_eq!((retained,changed_rows),(49547,7588));
        println!("PROOF_CONE_WIDE_PASS trials=4096 retained={retained} changed_rows={changed_rows}");
    }
    #[test]
    fn full_width_cycle_and_invalid_inputs() {
        let mut r=[0u64;64];
        for (i,row) in r.iter_mut().enumerate().take(63) { *row=1u64<<(i+1); }
        r[63]=1;
        assert_eq!(invalidated(&r,&r,1u64<<63),Ok(u64::MAX));
        assert_eq!(invalidated(&[1],&[1],0),Ok(0));
        assert_eq!(invalidated(&[1],&[0],0),Ok(1));
        assert_eq!(invalidated(&[],&[],0),Err(Error::InvalidGraph));
        assert_eq!(invalidated(&[0;65],&[0;65],0),Err(Error::InvalidGraph));
        assert_eq!(invalidated(&[0],&[0,0],0),Err(Error::InvalidGraph));
        assert_eq!(invalidated(&[0],&[2],0),Err(Error::InvalidGraph));
        assert_eq!(invalidated(&[0],&[0],2),Err(Error::InvalidGraph));
    }
}
