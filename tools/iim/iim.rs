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
/// Consolidate by complete value before applying domain-specific cardinality rules.
pub fn consolidate<T: Ord + Clone>(batch: &[(T, i64)]) -> Result<BTreeMap<T, i128>, Error> {
    let mut net = BTreeMap::new();
    for (value, w) in batch {
        let n = net.entry(value.clone()).or_insert(0i128);
        *n = n.checked_add(i128::from(*w)).ok_or(Error::Overflow)?;
    }
    net.retain(|_, w| *w != 0);
    Ok(net)
}

#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub struct Aggregate {
    pub count: u64,
    pub sum: i128,
    frequencies: BTreeMap<i64, u64>,
}
impl Aggregate {
    pub fn min(&self) -> Option<i64> {
        self.frequencies.keys().next().copied()
    }
    pub fn max(&self) -> Option<i64> {
        self.frequencies.keys().next_back().copied()
    }
    fn change(&mut self, value: i64, add: bool) {
        if add {
            self.count += 1;
            self.sum += i128::from(value);
            *self.frequencies.entry(value).or_default() += 1;
        } else {
            self.count -= 1;
            self.sum -= i128::from(value);
            let n = self.frequencies.get_mut(&value).unwrap();
            *n -= 1;
            if *n == 0 {
                self.frequencies.remove(&value);
            }
        }
    }
}
#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub struct State {
    pub version: u64,
    pub time: u64,
    pub rows: BTreeMap<u32, Rental>,
    index: BTreeMap<(u32, i32), u32>,
    deadlines: BTreeMap<(u64, u32), ()>,
    pub durations: BTreeMap<u32, Aggregate>,
    // Dependencies for this revision only. A consumer missing a revision must refresh.
    pub changed_cars: std::collections::BTreeSet<u32>,
}
impl State {
    fn index_row(&mut self, r: Rental, add: bool) {
        let group = self.durations.entry(r.car).or_default();
        // Unique u32 IDs and i32 endpoints bound counts and duration sums.
        group.change(i64::from(r.end) - i64::from(r.start), add);
        if group.count == 0 {
            self.durations.remove(&r.car);
        }
        if add {
            self.index.insert((r.car, r.start), r.id);
            if let Some(d) = r.until {
                self.deadlines.insert((d, r.id), ());
            }
        } else {
            self.index.remove(&(r.car, r.start));
            if let Some(d) = r.until {
                self.deadlines.remove(&(d, r.id));
            }
        }
    }
    fn stage(&mut self, t: u64, delta: &[(Rental, i64)]) -> Result<(), Error> {
        if t < self.time {
            return Err(Error::Stale);
        }
        let version = self.version.checked_add(1).ok_or(Error::Overflow)?;
        let net = consolidate(delta)?;
        let mut removed = BTreeMap::new();
        let mut inactive = BTreeMap::new();
        let mut changed = std::collections::BTreeSet::new();
        for &(_, id) in self.deadlines.range(..=(t, u32::MAX)).map(|(k, _)| k) {
            let old = self.rows[&id];
            inactive.insert(id, old);
            changed.insert(old.car);
        }
        for (&r, &w) in &net {
            if w != 1 && w != -1 {
                return Err(Error::Invalid);
            }
            changed.insert(r.car);
            if w < 0 {
                if self.rows.get(&r.id) != Some(&r) {
                    return Err(Error::Invalid);
                }
                removed.insert(r.id, r);
                if r.active(self.time) {
                    inactive.insert(r.id, r);
                }
            }
        }
        let mut additions = BTreeMap::new();
        let mut intervals = BTreeMap::<(u32, i32), i32>::new();
        for (r, w) in net {
            if w < 0 {
                continue;
            }
            if r.start >= r.end
                || (self.rows.contains_key(&r.id) && !removed.contains_key(&r.id))
                || additions.insert(r.id, r).is_some()
            {
                return Err(Error::Invalid);
            }
            if !r.active(t) {
                return Err(Error::Expired);
            }
            // Check both the surviving published intervals and earlier additions.
            // In each disjoint set only the rightmost start below end can witness overlap.
            let range = (r.car, i32::MIN)..(r.car, r.end);
            if let Some((_, id)) = self
                .index
                .range(range.clone())
                .rev()
                .find(|(_, id)| !inactive.contains_key(*id))
            {
                if self.rows[id].end > r.start {
                    return Err(Error::Conflict);
                }
            }
            if intervals
                .range(range)
                .next_back()
                .is_some_and(|(_, end)| *end > r.start)
            {
                return Err(Error::Conflict);
            }
            intervals.insert((r.car, r.start), r.end);
        }
        // All recoverable checks precede publication under the same mutex.
        for r in inactive.into_values() {
            self.index_row(r, false)
        }
        for id in removed.keys() {
            self.rows.remove(id);
        }
        for r in additions.into_values() {
            self.index_row(r, true);
            self.rows.insert(r.id, r);
        }
        self.changed_cars = changed;
        self.time = t;
        self.version = version;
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
        guard.stage(t, &batch)?;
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

#[test]
fn weights_and_cancellation() {
    assert_eq!(
        consolidate(&[("x", i64::MAX), ("x", 1), ("y", -1), ("y", 1)]).unwrap(),
        BTreeMap::from([("x", i128::from(i64::MAX) + 1)])
    );
}
#[test]
fn expiry_and_group_invalidation() {
    let b = Book::default();
    let a = Rental {
        id: 1,
        car: 7,
        start: 1,
        end: 4,
        until: Some(3),
    };
    let c = Rental {
        id: 2,
        start: 4,
        end: 7,
        until: None,
        ..a
    };
    b.apply(|| 0, &[(a, 1), (c, 1)]).unwrap();
    assert_eq!(b.snapshot().durations[&7].sum, 6);
    let before = b.snapshot();
    assert_eq!(
        b.apply(|| 3, &[(Rental { id: 3, ..c }, 1)]),
        Err(Error::Conflict)
    );
    assert_eq!(before, b.snapshot());
    b.apply(|| 3, &[]).unwrap();
    let s = b.snapshot();
    let g = &s.durations[&7];
    assert_eq!((g.count, g.sum, g.min(), g.max()), (1, 3, Some(3), Some(3)));
    assert_eq!(s.changed_cars.into_iter().collect::<Vec<_>>(), vec![7]);
    b.apply(|| 4, &[(a, -1), (c, -1)]).unwrap();
    assert!(b.snapshot().durations.is_empty());
}
#[test]
fn move_and_expiry_are_revision_scoped() {
    let b = Book::default();
    let a = Rental {
        id: 1,
        car: 1,
        start: i32::MIN,
        end: i32::MAX,
        until: Some(5),
    };
    let c = Rental { car: 2, ..a };
    b.apply(|| 0, &[(a, 1)]).unwrap();
    b.apply(|| 1, &[(c, 1), (a, -1)]).unwrap();
    let s = b.snapshot();
    assert_eq!(s.changed_cars.into_iter().collect::<Vec<_>>(), vec![1, 2]);
    assert_eq!(s.durations[&2].sum, 4294967295);
    assert!(!s.durations.contains_key(&1));
    b.apply(|| 4, &[]).unwrap();
    assert!(b.snapshot().changed_cars.is_empty());
    b.apply(|| 5, &[]).unwrap();
    assert!(b.snapshot().changed_cars.contains(&2));
    assert!(b.snapshot().durations.is_empty());
}
#[test]
fn overlapping_batch_and_overflow_do_not_publish() {
    let b = Book::default();
    let a = Rental {
        id: 1,
        car: 1,
        start: 1,
        end: 3,
        until: None,
    };
    let c = Rental { id: 2, ..a };
    assert_eq!(b.apply(|| 0, &[(a, 1), (c, 1)]), Err(Error::Conflict));
    assert_eq!(b.snapshot(), State::default());
    b.0.lock().unwrap().version = u64::MAX;
    let before = b.snapshot();
    assert_eq!(b.apply(|| 1, &[(a, 1)]), Err(Error::Overflow));
    assert_eq!(b.snapshot(), before);
}

/// Maintained read view over a fixed set of keys, including absent keys.
/// Scoped to its owner so equal version numbers in different books cannot alias.
pub struct DurationView<'a> {
    book: &'a Book,
    keys: std::collections::BTreeSet<u32>,
    revision: Option<u64>,
    values: BTreeMap<u32, Aggregate>,
}
impl Book {
    pub fn watch(&self, keys: impl IntoIterator<Item = u32>) -> DurationView<'_> {
        DurationView {
            book: self,
            keys: keys.into_iter().collect(),
            revision: None,
            values: BTreeMap::new(),
        }
    }
}
impl DurationView<'_> {
    /// Returns the observed version and number of groups refreshed.
    pub fn refresh(&mut self) -> (u64, usize) {
        let s = self.book.0.lock().unwrap();
        if self.revision == Some(s.version) {
            return (s.version, 0);
        }
        let mut work = 0;
        let mut load = |k: &u32| {
            work += 1;
            match s.durations.get(k) {
                Some(group) => {
                    self.values.insert(*k, group.clone());
                }
                None => {
                    self.values.remove(k);
                }
            }
        };
        if self.revision.and_then(|v| v.checked_add(1)) == Some(s.version) {
            self.keys.intersection(&s.changed_cars).for_each(&mut load);
        } else {
            self.keys.iter().for_each(&mut load);
        }
        self.revision = Some(s.version);
        (s.version, work)
    }
    /// Snapshot of the last refresh. Never use for mutation admission.
    pub fn cached(&self) -> &BTreeMap<u32, Aggregate> {
        &self.values
    }
}
#[test]
fn query_tracks_absence_unrelated_keys_and_skipped_revisions() {
    let b = Book::default();
    let mut v = b.watch([1, 2]);
    let a = Rental {
        id: 1,
        car: 1,
        start: 1,
        end: 3,
        until: Some(5),
    };
    let c = Rental {
        id: 2,
        car: 3,
        until: None,
        ..a
    };
    assert_eq!(v.refresh(), (0, 2));
    b.apply(|| 1, &[(c, 1)]).unwrap();
    assert_eq!(v.refresh(), (1, 0));
    b.apply(|| 2, &[(a, 1)]).unwrap();
    assert_eq!(v.refresh(), (2, 1));
    assert_eq!(v.cached()[&1].sum, 2);
    assert!(b.apply(|| 3, &[(Rental { id: 4, ..a }, 1)]).is_err());
    assert_eq!(v.refresh(), (2, 0));
    b.apply(|| 5, &[]).unwrap();
    b.apply(|| 6, &[(c, -1)]).unwrap();
    assert_eq!(v.refresh(), (4, 2));
    assert!(v.cached().is_empty());
}
