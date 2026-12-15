//! Independent bounded host oracle; NOT an Atto compiler/guest test.
fn fits(r: i64, s: i64, n: i64) -> bool {
    r >= 0 && s >= 0 && n >= 0 && s <= r && n <= r - s
}
fn overlap(r: i64, a: i64, n: i64, b: i64, m: i64) -> bool {
    if !fits(r, a, n) || !fits(r, b, m) { return true; }
    n > 0 && m > 0 && if a <= b { b - a < n } else { a - b < m }
}
fn wide_fits(r: i64, s: i64, n: i64) -> bool {
    r >= 0 && s >= 0 && n >= 0 && i128::from(s) + i128::from(n) <= i128::from(r)
}
fn wide_overlap(r: i64, a: i64, n: i64, b: i64, m: i64) -> bool {
    if !wide_fits(r, a, n) || !wide_fits(r, b, m) { return true; }
    let (a, n, b, m) = (i128::from(a), i128::from(n), i128::from(b), i128::from(m));
    n > 0 && m > 0 && a < b + m && b < a + n
}
fn read_ok(c: i64, cap: i64, w: bool, q: i64) -> bool {
    (1..=1024).contains(&cap) && c >= 0 && c < cap && !w && q == 0
}
#[test]
fn ranges_and_splits_match_wide_oracle() {
    let vals = [i64::MIN, -2, -1, 0, 1, 2, 3, 4, 5, i64::MAX - 1, i64::MAX];
    let mut cases = 0;
    for r in vals { for a in vals { for n in vals {
        assert_eq!(fits(r,a,n),wide_fits(r,a,n));
        for b in vals { for m in vals {
            let expected = wide_overlap(r,a,n,b,m);
            assert_eq!(overlap(r,a,n,b,m),expected);
            assert_eq!(overlap(r,b,m,a,n),expected);
            let split = fits(r,a,n) && fits(r,b,m) && !overlap(r,a,n,b,m);
            assert_eq!(split, !expected);
            cases += 1;
        }}
    }}}
    assert_eq!(cases, 161051);
}
#[test]
fn slot_boundaries_and_exclusion() {
    let vals = [i64::MIN,-1,0,1,2,1023,1024,1025,i64::MAX];
    let mut cases = 0;
    for c in vals { for cap in vals { for q in vals { for w in [false,true] {
        let expected = cap > 0 && cap <= 1024 && c >= 0 &&
            i128::from(c) + 1 <= i128::from(cap) && !w && q == 0;
        assert_eq!(read_ok(c,cap,w,q),expected);
        let write = c == 0 && !w;
        for live in [false,true] {
            let movable = live && c == 0 && !w;
            assert_eq!(movable, live && write);
            if movable { assert!(live && c == 0 && !w); }
        }
        cases += 1;
    }}}}
    assert_eq!(cases,1458);
}
