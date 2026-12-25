//! Bounded arithmetic model for layout-aware AOT vector windows.
//! Not a compiler, pointer/lease authority, machine code, or GPU evidence.
//! Consume only after compiler-owned schema, layout, epoch and owner checks.
//! Build: rustc --edition=2021 --test experiments/dop_vector_window_v1.rs -o /tmp/dop-vector-tests
//! Run: /tmp/dop-vector-tests

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Range,
    Granule,
}

fn valid_granule(n: u16) -> bool {
    n.is_power_of_two() && n <= 1024
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Window {
    pub first: u64,
    pub active: u16,
    pub requested: u16,
}

/// Plan a prefix mask for a single field. Logical initialized rows (not
/// allocation capacity) and loop end bound every lane. In AoSoA a window
/// additionally stays in the current tile. None means the loop is finished.
/// The caller must independently prove that active lane addresses are
/// contiguous/aligned or use a checked gather/scalar lowering.
pub fn next_window(
    live: u64,
    first: u64,
    end: u64,
    lanes: u16,
    tile: Option<u16>,
) -> Result<Option<Window>, Error> {
    if live > i64::MAX as u64 || first > end || end > live {
        return Err(Error::Range);
    }
    if !valid_granule(lanes) || tile.is_some_and(|t| !valid_granule(t)) {
        return Err(Error::Granule);
    }
    if first == end {
        return Ok(None);
    }
    let mut active = (end - first).min(u64::from(lanes));
    if let Some(t) = tile {
        let t = u64::from(t);
        active = active.min(t - first % t);
    }
    // active is <= 1024, and positive whenever first < end.
    Ok(Some(Window { first, active: active as u16, requested: lanes }))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Range {
    pub start: u64,
    pub end: u64,
    pub write_granule: u16,
    pub writes: bool,
}

/// Chapter 10's conservative coarser-granule conflict rule for one
/// authenticated logical field in one storage epoch. Shared-read pairs and
/// empty ranges do not conflict, but invalid metadata is always an error.
/// The caller may not use this to establish different-field disjointness:
/// that needs a verified physical layout and authentic owner/epoch.
/// Compare granule indices rather than rounding end up (which can overflow).
pub fn same_field_conflict(live: u64, a: Range, b: Range) -> Result<bool, Error> {
    if live > i64::MAX as u64 || [a,b].iter().any(|r| r.start > r.end || r.end > live) {
        return Err(Error::Range);
    }
    if !valid_granule(a.write_granule) || !valid_granule(b.write_granule) {
        return Err(Error::Granule);
    }
    if a.start == a.end || b.start == b.end || !(a.writes || b.writes) {
        return Ok(false);
    }
    let g = u64::from(a.write_granule.max(b.write_granule));
    Ok(a.start / g <= (b.end - 1) / g && b.start / g <= (a.end - 1) / g)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_small_windows_cover_live_rows_once_without_tail_or_tile_escape() {
        for live in 0..=33 {
            for lanes in [1,2,4,8,16,32,1024] {
                for tile in [None,Some(1),Some(2),Some(4),Some(8),Some(16),Some(32)] {
                    for start in 0..=live {
                        let mut first = start;
                        while let Some(w) = next_window(live, first, live, lanes, tile).unwrap() {
                            assert_eq!(w.first, first);
                            assert!((1..=lanes).contains(&w.active));
                            let last = first + u64::from(w.active) - 1;
                            assert!(last < live);
                            if let Some(t) = tile {
                                assert_eq!(first / u64::from(t), last / u64::from(t));
                            }
                            first = last + 1;
                        }
                        assert_eq!(first, live);
                    }
                }
            }
        }
    }

    #[test]
    fn coarser_granule_rejects_adjacent_but_physically_overlapping_writers() {
        let a = Range{start:0,end:12,write_granule:8,writes:true};
        let b = Range{start:12,end:24,write_granule:1,writes:true};
        assert_eq!(same_field_conflict(24,a,b),Ok(true));
        let c = Range{start:16,..b};
        assert_eq!(same_field_conflict(24,a,c),Ok(false));
        assert_eq!(same_field_conflict(24,Range{writes:false,..a},Range{writes:false,..b}),Ok(false));
        let empty = Range{start:12,end:12,..b};
        assert_eq!(same_field_conflict(24,a,empty),Ok(false));
    }

    #[test]
    fn rejects_invalid_ranges_and_granules_even_for_empty_operations() {
        assert_eq!(next_window(4,4,5,4,None),Err(Error::Range));
        assert_eq!(next_window(4,4,4,3,None),Err(Error::Granule));
        assert_eq!(next_window(4,0,4,4,Some(0)),Err(Error::Granule));
        let bad=Range{start:5,end:5,write_granule:1,writes:false};
        assert_eq!(same_field_conflict(4,bad,bad),Err(Error::Range));
        let max=i64::MAX as u64;
        let w=next_window(max,max-1,max,1024,Some(1024)).unwrap().unwrap();
        assert_eq!(w.active,1);
        let r=Range{start:max-1,end:max,write_granule:1024,writes:true};
        assert_eq!(same_field_conflict(max,r,r),Ok(true));
    }

    #[test]
    fn compare_conflict_formula_against_small_granule_enumeration() {
        for live in 0..=12 {
            for s in 0..=live { for e in s..=live {
                for t in 0..=live { for f in t..=live {
                    for g in [1,2,4,8] { for h in [1,2,4,8] {
                        let a=Range{start:s,end:e,write_granule:g,writes:true};
                        let b=Range{start:t,end:f,write_granule:h,writes:false};
                        let coarse=u64::from(g.max(h));
                        let expected=(s..e).any(|x| (t..f).any(|y| x/coarse==y/coarse));
                        assert_eq!(same_field_conflict(live,a,b),Ok(expected));
                    }}
                }}
            }}
        }
    }
}
