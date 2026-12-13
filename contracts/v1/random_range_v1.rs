//! Reference for stdlib/core/random_range.atto. Not a guest execution or RNG.
fn map_word(word: i64, bound: i64, domain: i64) -> Option<i64> {
    if !(0..domain).contains(&word) || !(1..=domain).contains(&bound) { return None; }
    let cutoff = (domain / bound) * bound;
    if word >= cutoff { None } else { Some(word - (word / bound) * bound) }
}

#[test]
fn every_small_domain_word_and_bound() {
    let (mut domains, mut draws, mut outputs) = (0, 0, 0);
    for width in 1..=10 {
        let domain = 1_i64 << width;
        for bound in 1..=domain {
            let mut counts = vec![0; bound as usize];
            for word in 0..domain {
                draws += 1;
                if let Some(result) = map_word(word, bound, domain) {
                    counts[result as usize] += 1;
                }
            }
            for count in counts {
                assert_eq!(count, domain / bound);
                outputs += 1;
            }
            domains += 1;
        }
    }
    assert_eq!((domains, draws, outputs), (2046, 1398100, 700073));
    // Direct modulo incorrectly maps 4 equiprobable inputs into 3 outputs.
    assert_eq!([0, 1, 2, 3].map(|x| x % 3), [0, 1, 2, 0]);
    assert_eq!(map_word(3, 3, 4), None);
}

#[test]
fn full_u32_boundaries() {
    let domain = 1_i64 << 32;
    for bound in [1, 2, 3, 255, 256, 65535, 65536, (1 << 31) + 1, domain - 1, domain] {
        let cutoff = (domain / bound) * bound;
        assert_eq!(map_word(0, bound, domain), Some(0));
        assert_eq!(map_word(cutoff - 1, bound, domain), Some(bound - 1));
        assert_eq!(map_word(cutoff, bound, domain), None);
        assert_eq!(map_word(domain, bound, domain), None);
        assert_eq!(map_word(-1, bound, domain), None);
    }
    for bound in [i64::MIN, -1, 0, domain + 1, i64::MAX] {
        assert_eq!(map_word(0, bound, domain), None);
    }
}
