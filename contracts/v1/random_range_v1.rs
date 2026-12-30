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

#[derive(Debug, Eq, PartialEq)]
enum SampleError { InvalidBound, InvalidBudget, EntropyUnavailable, InvalidWord, RetryExhausted }

// Candidate bounded adapter; no default RNG, no guest entropy injection API.
// 64 is an explicit reference-model ceiling, not a ratified runtime default.
fn bounded_sample(
    domain: i64, bound: i64, budget: usize,
    mut draw: impl FnMut() -> Option<i64>,
) -> Result<i64, SampleError> {
    if domain <= 0 || !(1..=domain).contains(&bound) { return Err(SampleError::InvalidBound); }
    if !(1..=64).contains(&budget) { return Err(SampleError::InvalidBudget); }
    for _ in 0..budget {
        let word = draw().ok_or(SampleError::EntropyUnavailable)?;
        if !(0..domain).contains(&word) { return Err(SampleError::InvalidWord); }
        if let Some(value) = map_word(word, bound, domain) { return Ok(value); }
    }
    Err(SampleError::RetryExhausted)
}

#[test]
fn bounded_retry_exhaustive_sequences() {
    let (mut sequences, mut cases, mut outputs, mut exhausted) = (0, 0, 0, 0);
    for domain in [2_i64, 4, 8] {
        for bound in 1..=domain {
            for budget in 1..=4_usize {
                let mut counts = vec![0_i64; bound as usize];
                let mut failures = 0_i64;
                for encoded in 0..domain.pow(budget as u32) {
                    let mut remaining = encoded;
                    let mut calls = 0;
                    let answer = bounded_sample(domain, bound, budget, || {
                        calls += 1;
                        let word = remaining % domain;
                        remaining /= domain;
                        Some(word)
                    });
                    assert!((1..=budget).contains(&calls));
                    match answer {
                        Ok(v) => counts[v as usize] += 1,
                        Err(SampleError::RetryExhausted) => {
                            assert_eq!(calls, budget);
                            failures += 1;
                        }
                        other => panic!("unexpected result: {other:?}"),
                    }
                    sequences += 1;
                }
                assert_eq!(failures, (domain % bound).pow(budget as u32));
                assert!(counts.iter().all(|&n| n == counts[0]));
                assert_eq!(counts.iter().sum::<i64>() + failures, domain.pow(budget as u32));
                cases += 1;
                outputs += bound;
                exhausted += failures;
            }
        }
    }
    assert_eq!((sequences, cases, outputs, exhausted), (38860, 56, 196, 188));
}

#[test]
fn retry_failure_and_no_extra_draw_controls() {
    let mut calls = 0;
    assert_eq!(bounded_sample(4, 0, 2, || { calls += 1; Some(0) }), Err(SampleError::InvalidBound));
    assert_eq!(bounded_sample(4, 3, 0, || { calls += 1; Some(0) }), Err(SampleError::InvalidBudget));
    assert_eq!(bounded_sample(4, 3, 65, || { calls += 1; Some(0) }), Err(SampleError::InvalidBudget));
    assert_eq!(calls, 0);
    assert_eq!(bounded_sample(4, 3, 2, || None), Err(SampleError::EntropyUnavailable));
    assert_eq!(bounded_sample(4, 3, 2, || Some(4)), Err(SampleError::InvalidWord));
    let mut words = [Some(3), None, Some(0)].into_iter();
    assert_eq!(bounded_sample(4, 3, 3, || words.next().expect("unexpected draw")), Err(SampleError::EntropyUnavailable));
    assert_eq!(words.next(), Some(Some(0)));
    let mut words = [3, 2, 1].into_iter();
    assert_eq!(bounded_sample(4, 3, 3, || words.next()), Ok(2));
    assert_eq!(words.next(), Some(1));
    let mut calls = 0;
    assert_eq!(bounded_sample(4, 3, 64, || { calls += 1; Some(3) }), Err(SampleError::RetryExhausted));
    assert_eq!(calls, 64);
}
