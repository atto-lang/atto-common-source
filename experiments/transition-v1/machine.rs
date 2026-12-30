//! Static, fixed-capacity reference profile. Actor owns the only live Machine.
//! IDs are stable wire tags. Guards are closed data, so cannot block or write.
pub type Id = u16;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    Shape,
    Conflict,
    Budget,
    Stale,
    Clock,
    Busy,
}
use Failure::*;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Exit(Id),
    Enter(Id),
}
#[derive(Clone, Copy)]
pub struct Node(pub Id, pub Option<Id>, pub usize);
#[derive(Clone, Copy)]
pub struct Edge<E>(pub Id, pub E, pub Id, pub u64);
pub struct Chart<'a, E> {
    pub nodes: &'a [Node],
    pub edges: &'a [Edge<E>],
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Image<const R: usize> {
    pub actor: u64,
    pub epoch: u64,
    pub version: u64,
    pub now: u64,
    pub deadline: Option<u64>,
    pub active: [Id; R],
}
pub struct Machine<'a, E, const R: usize, const Q: usize> {
    chart: &'a Chart<'a, E>,
    state: Image<R>,
    queue: [Option<E>; Q],
}

impl<E> Chart<'_, E> {
    fn node(&self, id: Id) -> Result<Node, Failure> {
        self.nodes.iter().find(|n| n.0 == id).copied().ok_or(Shape)
    }
    fn leaf(&self, id: Id) -> bool {
        !self.nodes.iter().any(|n| n.1 == Some(id))
    }
    fn path(&self, id: Id) -> Result<([Id; 8], usize), Failure> {
        let mut a = [0; 8];
        let mut i = 0;
        let mut at = Some(id);
        while let Some(x) = at {
            if a[..i].contains(&x) {
                return Err(Shape);
            }
            *a.get_mut(i).ok_or(Budget)? = x;
            i += 1;
            at = self.node(x)?.1
        }
        a[..i].reverse();
        Ok((a, i))
    }
    fn validate<const R: usize>(&self, s: &Image<R>) -> Result<(), Failure> {
        if R == 0
            || self.nodes.len() > 256
            || self.edges.len() > 1024
            || s.deadline.is_some_and(|t| t < s.now)
        {
            return Err(Shape);
        }
        for (i, &Node(id, parent, r)) in self.nodes.iter().enumerate() {
            if r >= R || self.nodes[..i].iter().any(|n| n.0 == id) {
                return Err(Shape);
            }
            if let Some(p) = parent {
                if self.node(p)?.2 != r {
                    return Err(Shape);
                }
            }
            self.path(id)?;
        }
        for Edge(from, _, to, _) in self.edges {
            if self.node(*from)?.2 != self.node(*to)?.2 || !self.leaf(*to) {
                return Err(Shape);
            }
        }
        for (r, &x) in s.active.iter().enumerate() {
            if self.node(x)?.2 != r || !self.leaf(x) {
                return Err(Shape);
            }
        }
        Ok(())
    }
}
impl<'a, E: Copy + Eq, const R: usize, const Q: usize> Machine<'a, E, R, Q> {
    pub fn new(chart: &'a Chart<'a, E>, state: Image<R>) -> Result<Self, Failure> {
        chart.validate(&state)?;
        if Q == 0 {
            return Err(Shape);
        }
        Ok(Self {
            chart,
            state,
            queue: [None; Q],
        })
    }
    pub fn snapshot(&self) -> Image<R> {
        self.state
    }
    pub fn send(&mut self, epoch: u64, e: E) -> Result<(), Failure> {
        if epoch != self.state.epoch {
            return Err(Stale);
        }
        *self.queue.iter_mut().find(|s| s.is_none()).ok_or(Busy)? = Some(e);
        Ok(())
    }
    pub fn advance(&mut self, now: u64, timeout: E) -> Result<(), Failure> {
        if now < self.state.now {
            return Err(Clock);
        }
        if self.state.deadline.is_some_and(|t| t <= now) {
            self.send(self.state.epoch, timeout)?;
            self.state.deadline = None
        }
        self.state.now = now;
        Ok(())
    }
    // One head event per turn. Publish the action log only after atomic local commit.
    pub fn turn<const B: usize>(
        &mut self,
        epoch: u64,
        version: u64,
    ) -> Result<[Option<Action>; B], Failure> {
        if (epoch, version) != (self.state.epoch, self.state.version) {
            return Err(Stale);
        }
        let event = self.queue[0].ok_or(Busy)?;
        let mut next = self.state;
        let mut log = [None; B];
        let mut used = 0;
        let mut emit = |a| {
            *log.get_mut(used).ok_or(Budget)? = Some(a);
            used += 1;
            Ok(())
        };
        for (r, &id) in self.state.active.iter().enumerate() {
            let (old, len) = self.chart.path(id)?;
            for &source in old[..len].iter().rev() {
                let mut eligible = self
                    .chart
                    .edges
                    .iter()
                    .filter(|e| e.0 == source && e.1 == event && e.3 <= self.state.now);
                if let Some(edge) = eligible.next() {
                    if eligible.next().is_some() {
                        return Err(Conflict);
                    }
                    let (new, n) = self.chart.path(edge.2)?;
                    let keep = old[..len]
                        .iter()
                        .zip(&new[..n])
                        .take_while(|(x, y)| x == y)
                        .count()
                        .min(len - 1);
                    for &x in old[keep..len].iter().rev() {
                        emit(Action::Exit(x))?
                    }
                    for &x in &new[keep..n] {
                        emit(Action::Enter(x))?
                    }
                    next.active[r] = edge.2;
                    break;
                }
            }
        }
        next.version = next.version.checked_add(1).ok_or(Budget)?;
        self.queue.rotate_left(1);
        self.queue[Q - 1] = None;
        self.state = next;
        Ok(log)
    }
}
// Two-region profile. Caller authenticates and binds chart identity externally.
impl<'a, E: Copy + Eq, const Q: usize> Machine<'a, E, 2, Q> {
    pub fn checkpoint(&self) -> Result<[u8; 46], Failure> {
        if self.queue.iter().any(Option::is_some) {
            return Err(Busy);
        }
        let s = self.state;
        let mut b = [0; 46];
        b[0] = 1;
        b[1] = s.deadline.is_some() as u8;
        for (dst, x) in b[2..42].chunks_exact_mut(8).zip([
            s.actor,
            s.epoch,
            s.version,
            s.now,
            s.deadline.unwrap_or(0),
        ]) {
            dst.copy_from_slice(&x.to_le_bytes())
        }
        for (dst, x) in b[42..].chunks_exact_mut(2).zip(s.active) {
            dst.copy_from_slice(&x.to_le_bytes())
        }
        Ok(b)
    }
    pub fn restore(
        chart: &'a Chart<'a, E>,
        bytes: &[u8],
        expected: (u64, u64, u64),
    ) -> Result<Self, Failure> {
        let b: &[u8; 46] = bytes.try_into().map_err(|_| Shape)?;
        let get = |i: usize| u64::from_le_bytes(b[i..i + 8].try_into().unwrap());
        let (actor, epoch, version) = (get(2), get(10), get(18));
        if (actor, epoch, version) != expected {
            return Err(Stale);
        }
        let deadline = match (b[1], get(34)) {
            (0, 0) => None,
            (1, t) => Some(t),
            _ => return Err(Shape),
        };
        let mut active = [
            u16::from_le_bytes([b[42], b[43]]),
            u16::from_le_bytes([b[44], b[45]]),
        ];
        match b[0] {
            0 if active[0] == 99 => active[0] = 2,
            1 => (),
            _ => return Err(Shape),
        }
        Self::new(
            chart,
            Image {
                actor,
                epoch: epoch.checked_add(1).ok_or(Stale)?,
                version,
                now: get(26),
                deadline,
                active,
            },
        )
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use Action::*;
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum Event {
        Start,
        Fault,
        Reset,
        Tick,
    }
    use Event::*;
    const N: [Node; 6] = [
        Node(1, None, 0),
        Node(2, Some(1), 0),
        Node(3, Some(1), 0),
        Node(4, None, 0),
        Node(5, None, 1),
        Node(6, None, 1),
    ];
    const T: [Edge<Event>; 6] = [
        Edge(2, Start, 3, 0),
        Edge(1, Fault, 4, 0),
        Edge(4, Reset, 2, 0),
        Edge(5, Fault, 6, 0),
        Edge(3, Tick, 2, 10),
        Edge(1, Tick, 4, 0),
    ];
    const C: Chart<Event> = Chart {
        nodes: &N,
        edges: &T,
    };
    const S: Image<2> = Image {
        actor: 7,
        epoch: 5,
        version: 0,
        now: 0,
        deadline: Some(10),
        active: [2, 5],
    };
    type M<'a> = Machine<'a, Event, 2, 2>;
    #[test]
    fn rollback_and_order() {
        let mut m = M::new(&C, S).unwrap();
        m.send(5, Fault).unwrap();
        assert_eq!(m.turn::<4>(5, 0), Err(Budget));
        assert_eq!(m.snapshot(), S);
        assert_eq!(
            m.turn::<5>(5, 0).unwrap(),
            [
                Some(Exit(2)),
                Some(Exit(1)),
                Some(Enter(4)),
                Some(Exit(5)),
                Some(Enter(6))
            ]
        );
        m.send(5, Reset).unwrap();
        assert_eq!(m.turn::<3>(5, 0), Err(Stale));
        assert_eq!(
            m.turn::<3>(5, 1).unwrap(),
            [Some(Exit(4)), Some(Enter(1)), Some(Enter(2))]
        );
    }
    #[test]
    fn malformed() {
        let mut nodes = N;
        nodes[0].1 = Some(2);
        assert!(M::new(&Chart { nodes: &nodes, ..C }, S).is_err());
        let mut t = T;
        t[0].2 = 5;
        assert!(M::new(&Chart { edges: &t, ..C }, S).is_err());
        t = T;
        t[5] = t[3];
        let c = Chart { edges: &t, ..C };
        let mut m = M::new(&c, S).unwrap();
        m.send(5, Fault).unwrap();
        assert_eq!(m.turn::<8>(5, 0), Err(Conflict));
        assert_eq!(m.snapshot(), S);
    }
    #[test]
    fn wire() {
        let mut m = M::new(&C, S).unwrap();
        let mut b = m.checkpoint().unwrap();
        assert_eq!(b.len(), 46);
        assert!(M::restore(&C, &b[..45], (7, 5, 0)).is_err());
        for stale in [(8, 5, 0), (7, 4, 0), (7, 5, 1)] {
            assert!(M::restore(&C, &b, stale).is_err())
        }
        b[0] = 2;
        assert!(M::restore(&C, &b, (7, 5, 0)).is_err());
        b[0] = 0;
        b[42] = 99;
        m = M::restore(&C, &b, (7, 5, 0)).unwrap();
        assert_eq!(m.snapshot(), Image { epoch: 6, ..S });
        assert_eq!(m.send(5, Start), Err(Stale));
        m.send(6, Start).unwrap();
        assert!(m.checkpoint().is_err());
        m.turn::<2>(6, 0).unwrap();
        let mut recovered = M::restore(&C, &m.checkpoint().unwrap(), (7, 6, 1)).unwrap();
        recovered.advance(10, Tick).unwrap();
        recovered.turn::<2>(7, 1).unwrap();
        assert_eq!(recovered.snapshot().active, [2, 5]);
    }
    #[test]
    fn bounded_fifo() {
        for depth in 0..=2 {
            let mut m = M::new(
                &C,
                Image {
                    active: [3, 5],
                    ..S
                },
            )
            .unwrap();
            for _ in 0..depth {
                m.send(5, Start).unwrap()
            }
            if depth == 2 {
                assert_eq!(m.advance(10, Tick), Err(Busy));
                assert_eq!(m.snapshot().now, 0);
                m.turn::<2>(5, 0).unwrap();
            }
            m.advance(10, Tick).unwrap();
            m.advance(11, Tick).unwrap();
            assert_eq!(m.advance(9, Tick), Err(Clock));
            for _ in 0..=depth.min(1) {
                m.turn::<2>(5, m.snapshot().version).unwrap();
            }
            assert_eq!(m.snapshot().active, [2, 5]);
            assert!(m.checkpoint().is_ok());
        }
    }
    #[test]
    fn exhaustive_six_turns() {
        for now in [9, 10] {
            for trace in 0..4096 {
                let mut m = M::new(&C, Image { now, ..S }).unwrap();
                let mut flat = [2, 5];
                for v in 0..6 {
                    let e = [Start, Fault, Reset, Tick][(trace >> (2 * v)) & 3];
                    flat[0] = match (flat[0], e) {
                        (2, Start) => 3,
                        (2 | 3, Fault) => 4,
                        (4, Reset) => 2,
                        (3, Tick) if now >= 10 => 2,
                        (2 | 3, Tick) => 4,
                        (x, _) => x,
                    };
                    if e == Fault {
                        flat[1] = 6
                    }
                    m.send(5, e).unwrap();
                    m.turn::<5>(5, v).unwrap();
                    assert_eq!(
                        m.snapshot().active,
                        flat,
                        "time {now}, trace {trace}, turn {v}"
                    );
                }
            }
        }
    }
}
