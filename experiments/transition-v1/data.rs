//! Canonical LSB-first storage and sorted, duplicate-free sparse rows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bits {
    len: usize,
    bytes: Vec<u8>,
}
impl Bits {
    pub fn new(len: usize) -> Self {
        Self {
            len,
            bytes: vec![0; len.div_ceil(8)],
        }
    }
    pub fn decode(len: usize, bytes: Vec<u8>) -> Option<Self> {
        if len.div_ceil(8) != bytes.len() || len % 8 != 0 && *bytes.last()? >> (len % 8) != 0 {
            return None;
        }
        Some(Self { len, bytes })
    }
    pub fn get(&self, i: usize) -> Option<bool> {
        (i < self.len).then(|| self.bytes[i / 8] & (1 << (i % 8)) != 0)
    }
    pub fn set(&mut self, i: usize, v: bool) -> Option<()> {
        if i >= self.len {
            return None;
        }
        let m = 1 << (i % 8);
        let b = &mut self.bytes[i / 8];
        if v {
            *b |= m
        } else {
            *b &= !m
        }
        Some(())
    }
    pub fn union(&self, rhs: &Self) -> Option<Self> {
        if self.len != rhs.len {
            return None;
        }
        Self::decode(
            self.len,
            self.bytes
                .iter()
                .zip(&rhs.bytes)
                .map(|(a, b)| a | b)
                .collect(),
        )
    }
}
pub struct Csr {
    offset: Vec<usize>,
    edge: Vec<usize>,
}
impl Csr {
    pub fn new(offset: Vec<usize>, edge: Vec<usize>) -> Option<Self> {
        let n = offset.len().checked_sub(1)?;
        if offset[0] != 0
            || offset[n] != edge.len()
            || offset.windows(2).any(|w| w[0] > w[1])
            || edge.iter().any(|&i| i >= n)
        {
            return None;
        }
        if offset
            .windows(2)
            .any(|w| edge[w[0]..w[1]].windows(2).any(|p| p[0] >= p[1]))
        {
            return None;
        }
        Some(Self { offset, edge })
    }
    pub fn row(&self, i: usize) -> Option<&[usize]> {
        Some(&self.edge[*self.offset.get(i)?..*self.offset.get(i + 1)?])
    }
}
#[derive(Clone, Copy)]
pub enum Gate {
    Input,
    And(usize, usize),
    Or(usize, usize),
    Not(usize),
}
pub struct Network {
    gate: Vec<Gate>,
    fanout: Csr,
    value: Bits,
    version: u64,
}
impl Network {
    pub fn new(gate: Vec<Gate>) -> Option<Self> {
        let n = gate.len();
        let mut rows = vec![vec![]; n];
        let mut value = Bits::new(n);
        for (i, &g) in gate.iter().enumerate() {
            let mut link = |j: usize| {
                if j >= i {
                    return None;
                }
                if rows[j].last() != Some(&i) {
                    rows[j].push(i)
                }
                Some(())
            };
            match g {
                Gate::Input => (),
                Gate::And(a, b) | Gate::Or(a, b) => {
                    link(a)?;
                    link(b)?
                }
                Gate::Not(a) => link(a)?,
            }
            value.set(i, Self::eval(g, &value, i)?)?;
        }
        let mut offset = vec![0];
        let mut edge = vec![];
        for row in rows {
            edge.extend(row);
            offset.push(edge.len())
        }
        Some(Self {
            gate,
            fanout: Csr::new(offset, edge)?,
            value,
            version: 0,
        })
    }
    fn eval(g: Gate, b: &Bits, i: usize) -> Option<bool> {
        Some(match g {
            Gate::Input => b.get(i)?,
            Gate::And(a, c) => b.get(a)? && b.get(c)?,
            Gate::Or(a, c) => b.get(a)? || b.get(c)?,
            Gate::Not(a) => !b.get(a)?,
        })
    }
    // Caller supplies the machine's committed sequence and changed input values.
    pub fn apply(&mut self, version: u64, delta: &[(usize, bool)]) -> Option<usize> {
        if self.version.checked_add(1)? != version {
            return None;
        }
        let n = self.gate.len();
        let mut next = self.value.clone();
        let mut dirty = Bits::new(n);
        for &(i, v) in delta {
            if !matches!(self.gate.get(i)?, Gate::Input) || dirty.get(i)? {
                return None;
            }
            dirty.set(i, true)?;
            next.set(i, v)?;
        }
        let mut count = 0;
        for i in 0..n {
            if !dirty.get(i)? {
                continue;
            }
            count += 1;
            let v = Self::eval(self.gate[i], &next, i)?;
            next.set(i, v)?;
            if self.value.get(i)? != v {
                for &j in self.fanout.row(i)? {
                    dirty.set(j, true)?
                }
            }
        }
        self.value = next;
        self.version = version;
        Some(count)
    }
    pub fn output(&self, i: usize) -> Option<bool> {
        self.value.get(i)
    }
}
// Generated at compile time by a bounded insertion network variant.
pub const fn schedule<const N: usize, const K: usize>() -> [(usize, usize); K] {
    assert!(N > 0 && N <= 64 && K == N * (N - 1) / 2);
    let mut pairs = [(0, 0); K];
    let mut i = 1;
    let mut k = 0;
    while i < N {
        let mut j = i;
        while j > 0 {
            pairs[k] = (j - 1, j);
            k += 1;
            j -= 1
        }
        i += 1
    }
    pairs
}
#[test]
fn canonical() {
    assert!(Bits::decode(3, vec![8]).is_none());
    let mut b = Bits::new(9);
    assert!(b.set(9, true).is_none());
    b.set(8, true).unwrap();
    assert_eq!(b.union(&Bits::new(9)).unwrap().get(8), Some(true));
    for (o, e) in [
        (vec![0, 2, 1], vec![0]),
        (vec![0, 2], vec![0, 0]),
        (vec![0, 1], vec![1]),
    ] {
        assert!(Csr::new(o, e).is_none())
    }
}
#[test]
fn delta_equivalence() {
    use Gate::*;
    assert!(Network::new(vec![Not(0)]).is_none());
    let mut n = Network::new(vec![Input, Input, And(0, 1), Not(2), Or(0, 3)]).unwrap();
    assert_eq!(n.apply(1, &[(0, true), (0, false)]), None);
    for v in 1..=16 {
        let a = v & 1 == 1;
        let b = v & 2 == 2;
        n.apply(v, &[(0, a), (1, b)]).unwrap();
        assert_eq!(n.output(3), Some(!(a && b)));
        assert_eq!(n.output(4), Some(a || !(a && b)));
        assert!(n.apply(v, &[]).is_none())
    }
    assert_eq!(n.apply(17, &[(0, false)]), Some(1));
}
#[test]
fn network_sort() {
    const STEPS: [(usize, usize); 28] = schedule::<8, 28>();
    for mask in 0..256 {
        let mut xs: [i32; 8] = std::array::from_fn(|i| (mask >> i) & 1);
        let mut want = xs;
        want.sort();
        for (a, b) in STEPS {
            if xs[a] > xs[b] {
                xs.swap(a, b)
            }
        }
        assert_eq!(xs, want)
    }
}
