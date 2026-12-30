//! Host reference for INV-012..015. One mutex serializes validation and publication.
//! Each caller supplies a trusted time sampled under the mutex (seconds in one domain).
use std::{collections::BTreeMap, sync::Mutex};
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct Rental {
    pub id: u32,
    pub car: u32,
    pub start: i32,
    pub end: i32,
    /// None denotes a confirmed booking.
    pub until: Option<u64>,
}
impl Rental {
    fn active(self, t: u64) -> bool {
        self.until.map_or(true, |d| t < d)
    }
}
#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    Invalid,
    Conflict,
    Stale,
    Expired,
    Overflow,
}
#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub struct State {
    pub version: u64,
    pub time: u64,
    pub rows: BTreeMap<u32, Rental>,
    // Active intervals for each car are disjoint in every accepted state.
    index: BTreeMap<(u32, i32), u32>,
    deadlines: BTreeMap<(u64, u32), ()>,
}
impl State {
    fn unindex(&mut self, r: Rental) {
        self.index.remove(&(r.car, r.start));
        if let Some(d) = r.until {
            self.deadlines.remove(&(d, r.id));
        }
    }
    fn stage(&mut self, t: u64, delta: &[(Rental, i64)]) -> Result<(), Error> {
        if t < self.time {
            return Err(Error::Stale);
        }
        let mut net = BTreeMap::new();
        for &(r, w) in delta {
            let n = net.entry(r).or_insert(0i128);
            *n += i128::from(w);
        }
        net.retain(|_, w| *w != 0);
        while let Some((&(d, id), _)) = self.deadlines.first_key_value() {
            if d > t {
                break;
            }
            self.unindex(self.rows[&id]);
        }
        for (&r, &w) in &net {
            if w != 1 && w != -1 {
                return Err(Error::Invalid);
            }
            if w < 0 {
                if self.rows.remove(&r.id) != Some(r) {
                    return Err(Error::Invalid);
                }
                if r.active(t) {
                    self.unindex(r)
                }
            }
        }
        for (r, w) in net {
            if w < 0 {
                continue;
            }
            if r.start >= r.end || self.rows.contains_key(&r.id) {
                return Err(Error::Invalid);
            }
            if !r.active(t) {
                return Err(Error::Expired);
            }
            // Largest start below end suffices because existing intervals are disjoint.
            if let Some((_, id)) = self
                .index
                .range((r.car, i32::MIN)..(r.car, r.end))
                .next_back()
            {
                if self.rows[id].end > r.start {
                    return Err(Error::Conflict);
                }
            }
            self.index.insert((r.car, r.start), r.id);
            if let Some(d) = r.until {
                self.deadlines.insert((d, r.id), ());
            }
            self.rows.insert(r.id, r);
        }
        self.time = t;
        self.version = self.version.checked_add(1).ok_or(Error::Overflow)?;
        Ok(())
    }
}
#[derive(Default)]
pub struct Book(Mutex<State>);
impl Book {
    pub fn snapshot(&self) -> State {
        self.0.lock().unwrap().clone()
    }
    /// Administrative signed changes. Confirmation must use confirm to check the deadline.
    pub fn apply(&self, clock: impl FnOnce() -> u64, delta: &[(Rental, i64)]) -> Result<(), Error> {
        self.commit(clock, |_, _| Ok(delta.to_vec()))
    }
    pub fn confirm(
        &self,
        clock: impl FnOnce() -> u64,
        hold: Rental,
        version: u64,
    ) -> Result<(), Error> {
        self.commit(clock, |s, t| {
            if s.version != version || s.rows.get(&hold.id) != Some(&hold) {
                return Err(Error::Stale);
            }
            if hold.until.is_none() || !hold.active(t) {
                return Err(Error::Expired);
            }
            Ok(vec![
                (hold, -1),
                (
                    Rental {
                        until: None,
                        ..hold
                    },
                    1,
                ),
            ])
        })
    }
    fn commit(
        &self,
        clock: impl FnOnce() -> u64,
        changes: impl FnOnce(&State, u64) -> Result<Vec<(Rental, i64)>, Error>,
    ) -> Result<(), Error> {
        let mut guard = self.0.lock().unwrap();
        let t = clock();
        let batch = changes(&guard, t)?;
        let mut next = guard.clone();
        next.stage(t, &batch)?;
        *guard = next;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn row(id: u32, start: i32, end: i32) -> Rental {
        Rental {
            id,
            car: 42,
            start,
            end,
            until: None,
        }
    }
    #[test]
    fn signed_batch_and_rollback() {
        let b = Book::default();
        let a = row(1, 1, 5);
        let c = row(2, 5, 7);
        b.apply(|| 0, &[(a, 2), (a, -1), (c, 1)]).unwrap();
        let before = b.snapshot();
        for batch in [
            vec![(a, -1), (row(1, 2, 6), 1)],
            vec![(a, -2)],
            vec![(row(9, 5, 5), 1)],
            vec![(c, -1), (row(9, 2, 3), 1)],
        ] {
            assert!(b.apply(|| 1, &batch).is_err());
            assert_eq!(b.snapshot(), before);
        }
        b.apply(|| 2, &[(row(3, 1, 7), 1), (a, -1), (c, -1)])
            .unwrap();
        assert_eq!(b.snapshot().rows.len(), 1);
    }
    #[test]
    fn deadlines() {
        let a = Rental {
            until: Some(180),
            ..row(1, 1, 5)
        };
        for t in [179, 180, 181] {
            let b = Book::default();
            b.apply(|| 0, &[(a, 1)]).unwrap();
            assert_eq!(b.confirm(|| t, a, 1).is_ok(), t < 180);
            assert_eq!(b.apply(|| 200, &[(row(2, 2, 4), 1)]).is_ok(), t >= 180);
            assert_eq!(b.snapshot().index.len(), 1);
            assert!(b.snapshot().deadlines.is_empty());
            assert_eq!(b.apply(|| 1, &[]), Err(Error::Stale));
        }
    }
    #[test]
    fn phantom() {
        let b = Book::default();
        let gate = std::sync::Barrier::new(2);
        std::thread::scope(|s| {
            let run = |r| {
                gate.wait();
                b.apply(|| 0, &[(r, 1)])
            };
            let x = s.spawn(move || run(row(1, 1, 5)));
            let y = run(row(2, 3, 7));
            assert!(matches!(
                (x.join().unwrap(), y),
                (Ok(()), Err(Error::Conflict)) | (Err(Error::Conflict), Ok(()))
            ));
        });
        assert_eq!(b.snapshot().version, 1);
    }
}
