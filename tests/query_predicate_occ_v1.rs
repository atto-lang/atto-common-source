// AI-assisted: OpenAI ChatGPT (GPT-6.2).
// HOST_MODEL_ONLY. Standalone finite oracle for query read-set validation and
// single-domain optimistic commits. Not a guest runtime, compiler or storage engine.
// Run: rustc --edition=2021 --test tests/query_predicate_occ_v1.rs -D warnings -o /tmp/query_predicate_occ_v1 && /tmp/query_predicate_occ_v1
//
// Fixed integer-key universe 0..N, scalar values, serialized commit. Each slot
// retains a version even when absent. A range observes *every* slot it covers,
// including holes. This is deliberately exact and bounded, not a proposed
// production implementation of predicate indexes or an MVCC storage layout.
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Slot {
    value: Option<i64>,
    version: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Error {
    Bounds,
    ForeignDomain,
    Conflict,
    Exhausted,
}

#[derive(Clone)]
struct Snapshot<const N: usize> {
    domain: Arc<()>,
    slots: [Slot; N],
    revision: u64,
}

struct Store<const N: usize> {
    current: Snapshot<N>,
}

impl<const N: usize> Store<N> {
    fn new(values: [Option<i64>; N]) -> Self {
        Self {
            current: Snapshot {
                domain: Arc::new(()),
                slots: values.map(|value| Slot { value, version: 0 }),
                revision: 0,
            },
        }
    }

    fn snapshot(&self) -> Snapshot<N> {
        self.current.clone()
    }

    fn begin(&self) -> Tx<N> {
        Tx {
            read: TrackedRead::new(self.snapshot()),
            writes: [None; N],
        }
    }

    // Consumes the transaction, so it cannot publish twice.
    // No suspension or user callback is possible within this boundary.
    fn commit(&mut self, tx: Tx<N>) -> Result<u64, Error> {
        let deps = tx.read.dependencies();
        deps.validate(&self.current)?;
        for (i, write) in tx.writes.iter().enumerate() {
            if write.is_some() && tx.read.base.slots[i].version != self.current.slots[i].version {
                return Err(Error::Conflict);
            }
        }

        let changed = tx
            .writes
            .iter()
            .enumerate()
            .any(|(i, write)| write.is_some_and(|value| value != self.current.slots[i].value));
        if !changed {
            return Ok(self.current.revision);
        }
        let revision = self
            .current
            .revision
            .checked_add(1)
            .ok_or(Error::Exhausted)?;
        let mut candidate = self.current.clone();
        for (i, write) in tx.writes.into_iter().enumerate() {
            if let Some(value) = write {
                if value != candidate.slots[i].value {
                    candidate.slots[i] = Slot {
                        value,
                        version: revision,
                    };
                }
            }
        }
        candidate.revision = revision;
        self.current = candidate;
        Ok(revision)
    }
}

// Domain marker is a host-model identity, not an authenticated guest capability.
// Arc identity cannot be reused while a read-set or snapshot retains it.
struct ReadSet<const N: usize> {
    domain: Arc<()>,
    versions: [Option<u64>; N],
}

impl<const N: usize> ReadSet<N> {
    fn validate(&self, current: &Snapshot<N>) -> Result<(), Error> {
        if !Arc::ptr_eq(&self.domain, &current.domain) {
            return Err(Error::ForeignDomain);
        }
        if self
            .versions
            .iter()
            .zip(&current.slots)
            .any(|(observed, slot)| observed.is_some_and(|version| version != slot.version))
        {
            return Err(Error::Conflict);
        }
        Ok(())
    }
}

struct TrackedRead<const N: usize> {
    base: Snapshot<N>,
    observed: [bool; N],
}

fn check_range<const N: usize>(lo: usize, hi: usize) -> Result<(), Error> {
    if lo <= hi && hi <= N {
        Ok(())
    } else {
        Err(Error::Bounds)
    }
}

impl<const N: usize> TrackedRead<N> {
    fn new(base: Snapshot<N>) -> Self {
        Self {
            base,
            observed: [false; N],
        }
    }

    fn point(&mut self, key: usize) -> Result<Option<i64>, Error> {
        let slot = self.base.slots.get(key).ok_or(Error::Bounds)?;
        self.observed[key] = true; // record even None
        Ok(slot.value)
    }

    fn range(&mut self, lo: usize, hi: usize) -> Result<[Option<i64>; N], Error> {
        check_range::<N>(lo, hi)?;
        let mut result = [None; N];
        for (i, output) in result.iter_mut().enumerate().take(hi).skip(lo) {
            *output = self.point(i)?;
        }
        Ok(result)
    }

    fn dependencies(&self) -> ReadSet<N> {
        ReadSet {
            domain: self.base.domain.clone(),
            versions: std::array::from_fn(|i| {
                self.observed[i].then_some(self.base.slots[i].version)
            }),
        }
    }
}

struct Tx<const N: usize> {
    read: TrackedRead<N>,
    // Outer None = no write; Some(None) = delete.
    writes: [Option<Option<i64>>; N],
}

impl<const N: usize> Tx<N> {
    fn point(&mut self, key: usize) -> Result<Option<i64>, Error> {
        let base = self.read.point(key)?;
        Ok(self.writes[key].unwrap_or(base))
    }

    fn range(&mut self, lo: usize, hi: usize) -> Result<[Option<i64>; N], Error> {
        check_range::<N>(lo, hi)?;
        let mut result = [None; N];
        for (i, output) in result.iter_mut().enumerate().take(hi).skip(lo) {
            *output = self.point(i)?;
        }
        Ok(result)
    }

    fn write(&mut self, key: usize, value: Option<i64>) -> Result<(), Error> {
        *self.writes.get_mut(key).ok_or(Error::Bounds)? = Some(value);
        Ok(())
    }

    // Cancellation before commit only drops private staged state.
    fn abort(self) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn values<const N: usize>(store: &Store<N>) -> [Option<i64>; N] {
        store.current.slots.map(|s| s.value)
    }

    fn write<const N: usize>(store: &mut Store<N>, key: usize, value: Option<i64>) {
        let mut tx = store.begin();
        tx.write(key, value).unwrap();
        store.commit(tx).unwrap();
    }

    #[test]
    fn absent_point_and_empty_result_range_detect_insert() {
        let mut store = Store::new([None; 4]);
        let mut point = TrackedRead::new(store.snapshot());
        let mut range = TrackedRead::new(store.snapshot());
        assert_eq!(point.point(2), Ok(None));
        assert_eq!(range.range(1, 3), Ok([None; 4]));
        let (point, range) = (point.dependencies(), range.dependencies());
        write(&mut store, 2, Some(7));
        assert_eq!(point.validate(&store.current), Err(Error::Conflict));
        assert_eq!(range.validate(&store.current), Err(Error::Conflict));
    }

    #[test]
    fn outside_range_and_zero_width_range_are_reusable() {
        let mut store = Store::new([None; 4]);
        let mut range = TrackedRead::new(store.snapshot());
        range.range(1, 3).unwrap();
        let mut empty = TrackedRead::new(store.snapshot());
        empty.range(2, 2).unwrap();
        write(&mut store, 3, Some(9));
        write(&mut store, 0, Some(9));
        assert_eq!(range.dependencies().validate(&store.current), Ok(()));
        write(&mut store, 2, Some(9));
        assert_eq!(
            range.dependencies().validate(&store.current),
            Err(Error::Conflict)
        );
        assert_eq!(empty.dependencies().validate(&store.current), Ok(()));
    }

    #[test]
    fn deletion_update_and_aba_invalidate_but_noop_does_not() {
        let mut store = Store::new([Some(1), Some(2), None]);
        let mut old = TrackedRead::new(store.snapshot());
        old.range(0, 2).unwrap();
        let deps = old.dependencies();
        write(&mut store, 0, Some(1));
        assert_eq!(store.current.revision, 0);
        assert_eq!(deps.validate(&store.current), Ok(()));
        write(&mut store, 0, None);
        write(&mut store, 0, Some(1));
        assert_eq!(deps.validate(&store.current), Err(Error::Conflict));
        assert_eq!(old.base.slots[0].value, Some(1));
        let mut now = TrackedRead::new(store.snapshot());
        now.range(0, 2).unwrap();
        write(&mut store, 1, Some(3));
        assert_eq!(
            now.dependencies().validate(&store.current),
            Err(Error::Conflict)
        );
    }

    #[test]
    fn dynamic_dependency_replacement_after_successful_evaluation() {
        let mut store = Store::new([Some(1), Some(10), Some(20)]);
        fn evaluate(base: Snapshot<3>) -> (Option<i64>, ReadSet<3>) {
            let mut query = TrackedRead::new(base);
            let key = if query.point(0).unwrap() == Some(1) {
                1
            } else {
                2
            };
            let value = query.point(key).unwrap();
            (value, query.dependencies())
        }
        let (value, deps) = evaluate(store.snapshot());
        assert_eq!(value, Some(10));
        write(&mut store, 0, Some(0));
        assert_eq!(deps.validate(&store.current), Err(Error::Conflict));
        let (value, replacement) = evaluate(store.snapshot());
        assert_eq!(value, Some(20));
        write(&mut store, 1, Some(11));
        assert_eq!(replacement.validate(&store.current), Ok(()));
        write(&mut store, 2, Some(21));
        assert_eq!(replacement.validate(&store.current), Err(Error::Conflict));
    }

    #[test]
    fn phantom_insert_rejects_whole_transaction() {
        let mut store = Store::new([None; 4]);
        let mut tx = store.begin();
        assert_eq!(tx.range(0, 3), Ok([None; 4]));
        tx.write(3, Some(99)).unwrap();
        write(&mut store, 1, Some(4));
        assert_eq!(store.commit(tx), Err(Error::Conflict));
        assert_eq!(values(&store), [None, Some(4), None, None]);
    }

    #[test]
    fn blind_write_conflict_rejects_without_partial_publish() {
        let mut store = Store::new([None; 3]);
        let mut tx = store.begin();
        tx.write(0, Some(11)).unwrap();
        tx.write(1, Some(12)).unwrap();
        write(&mut store, 1, Some(13));
        assert_eq!(store.commit(tx), Err(Error::Conflict));
        assert_eq!(values(&store), [None, Some(13), None]);
    }

    #[test]
    fn write_skew_is_rejected() {
        let mut store = Store::new([Some(1), Some(1)]);
        let mut first = store.begin();
        let mut second = store.begin();
        assert_eq!(first.point(1), Ok(Some(1)));
        assert_eq!(second.point(0), Ok(Some(1)));
        first.write(0, None).unwrap();
        second.write(1, None).unwrap();
        assert_eq!(store.commit(first), Ok(1));
        assert_eq!(store.commit(second), Err(Error::Conflict));
        assert_eq!(values(&store), [None, Some(1)]);
    }

    #[test]
    fn read_own_writes_and_snapshot_isolation_and_abort() {
        let mut store = Store::new([Some(1), None]);
        let before = store.snapshot();
        let mut tx = store.begin();
        tx.write(0, None).unwrap();
        tx.write(1, Some(4)).unwrap();
        assert_eq!(tx.range(0, 2), Ok([None, Some(4)]));
        tx.abort();
        assert_eq!(values(&store), [Some(1), None]);
        let mut next = store.begin();
        next.write(1, Some(5)).unwrap();
        assert_eq!(store.commit(next), Ok(1));
        assert_eq!(before.slots.map(|s| s.value), [Some(1), None]);
    }

    #[test]
    fn independent_domains_and_bounds_fail_closed() {
        let mut a = Store::new([None; 2]);
        let b = Store::new([None; 2]);
        let mut read = TrackedRead::new(b.snapshot());
        assert_eq!(read.point(2), Err(Error::Bounds));
        assert_eq!(read.range(1, 0), Err(Error::Bounds));
        assert_eq!(read.range(0, 3), Err(Error::Bounds));
        assert_eq!(
            read.dependencies().validate(&a.current),
            Err(Error::ForeignDomain)
        );
        assert_eq!(a.commit(b.begin()), Err(Error::ForeignDomain));
        assert_eq!(values(&a), [None; 2]);
    }

    #[test]
    fn overflow_does_not_partially_publish() {
        let mut store = Store::new([None; 2]);
        store.current.revision = u64::MAX;
        let mut tx = store.begin();
        tx.write(0, Some(1)).unwrap();
        tx.write(1, Some(2)).unwrap();
        assert_eq!(store.commit(tx), Err(Error::Exhausted));
        assert_eq!(values(&store), [None; 2]);
        assert_eq!(store.current.revision, u64::MAX);
    }

    #[test]
    fn defective_empty_range_dependency_is_detected() {
        let mut store = Store::new([None; 2]);
        let mut read = TrackedRead::new(store.snapshot());
        let observed = read.range(0, 2).unwrap();
        let correct = read.dependencies();
        // Mutant: a range observation tracks only present records.
        let mut broken = correct.versions;
        for (version, value) in broken.iter_mut().zip(observed) {
            if value.is_none() {
                *version = None;
            }
        }
        let mutant = ReadSet {
            domain: correct.domain.clone(),
            versions: broken,
        };
        write(&mut store, 1, Some(8));
        assert_eq!(correct.validate(&store.current), Err(Error::Conflict));
        assert_eq!(mutant.validate(&store.current), Ok(()));
        assert_ne!(observed, values(&store)); // proves mutant permits stale result
    }

    #[test]
    fn bounded_two_transaction_histories_compare_to_independent_serial_oracle() {
        #[derive(Clone, Copy)]
        enum Read {
            Point(usize),
            Range(usize, usize),
        }
        // Independent oracle: no versions and no read-set validation.
        fn read_plain(read: Read, state: &[Option<i64>; 3]) -> [Option<i64>; 3] {
            match read {
                Read::Point(k) => std::array::from_fn(|i| if i == k { state[i] } else { None }),
                Read::Range(lo, hi) => {
                    std::array::from_fn(|i| if lo <= i && i < hi { state[i] } else { None })
                }
            }
        }
        fn run_read(tx: &mut Tx<3>, read: Read) -> [Option<i64>; 3] {
            match read {
                Read::Point(k) => {
                    let mut out = [None; 3];
                    out[k] = tx.point(k).unwrap();
                    out
                }
                Read::Range(lo, hi) => tx.range(lo, hi).unwrap(),
            }
        }
        let reads = [
            Read::Point(0),
            Read::Point(1),
            Read::Point(2),
            Read::Range(0, 1),
            Read::Range(1, 3),
            Read::Range(0, 3),
            Read::Range(2, 2),
        ];
        let writes = [
            (0, None),
            (0, Some(2)),
            (1, None),
            (1, Some(2)),
            (2, None),
            (2, Some(2)),
        ];
        let mut checked = 0;
        for mask in 0..8 {
            let initial = std::array::from_fn(|i| (mask & (1 << i) != 0).then_some(1));
            for r1 in reads {
                for r2 in reads {
                    for w1 in writes {
                        for w2 in writes {
                            for reverse in [false, true] {
                                let mut store = Store::new(initial);
                                let mut a = store.begin();
                                let mut b = store.begin();
                                let va = run_read(&mut a, r1);
                                let vb = run_read(&mut b, r2);
                                a.write(w1.0, w1.1).unwrap();
                                b.write(w2.0, w2.1).unwrap();
                                let mut serial = initial;
                                let mut sequence = [(a, r1, va, w1), (b, r2, vb, w2)];
                                if reverse {
                                    sequence.swap(0, 1);
                                }
                                for (tx, read, observed, (key, value)) in sequence {
                                    let before = store.current.slots;
                                    let revision = store.current.revision;
                                    match store.commit(tx) {
                                        Ok(_) => {
                                            assert_eq!(observed, read_plain(read, &serial));
                                            serial[key] = value;
                                            assert_eq!(values(&store), serial);
                                        }
                                        Err(Error::Conflict) => {
                                            assert_eq!(store.current.slots, before);
                                            assert_eq!(store.current.revision, revision);
                                        }
                                        unexpected => {
                                            panic!("unexpected commit outcome: {unexpected:?}")
                                        }
                                    }
                                }
                                checked += 1;
                            }
                        }
                    }
                }
            }
        }
        assert_eq!(checked, 28_224);
        println!("SERIAL_HISTORIES_CHECKED={checked}");
    }
}
