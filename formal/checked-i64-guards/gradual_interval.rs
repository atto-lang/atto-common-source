//! Reference interval rules for AttoSpec gradual verification v1.
//! Inputs are abstract facts, NOT authenticated compiler SSA facts.
//! ModelSafe is not authorization to erase a production runtime check.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Interval {
    lo: i64,
    hi: i64,
}

impl Interval {
    pub fn new(lo: i64, hi: i64) -> Option<Self> {
        (lo <= hi).then_some(Self { lo, hi })
    }
    pub const fn full() -> Self {
        Self { lo: i64::MIN, hi: i64::MAX }
    }
    fn contains(self, x: i64) -> bool {
        self.lo <= x && x <= self.hi
    }
}

#[derive(Clone, Copy, Debug)]
pub enum Obligation {
    Add(Interval, Interval),
    Sub(Interval, Interval),
    Mul(Interval, Interval),
    Neg(Interval),
    Div(Interval, Interval),
    Index { index: Interval, length: Interval },
    Unsupported,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    ModelSafe,
    Unknown,
    Unsupported,
}

fn in_i64(lo: i128, hi: i128) -> bool {
    lo >= i128::from(i64::MIN) && hi <= i128::from(i64::MAX)
}

pub fn classify(obligation: Obligation) -> Outcome {
    use Obligation::*;
    let safe = match obligation {
        Add(a, b) => in_i64(
            i128::from(a.lo) + i128::from(b.lo),
            i128::from(a.hi) + i128::from(b.hi),
        ),
        Sub(a, b) => in_i64(
            i128::from(a.lo) - i128::from(b.hi),
            i128::from(a.hi) - i128::from(b.lo),
        ),
        Mul(a, b) => {
            let corners = [
                i128::from(a.lo) * i128::from(b.lo),
                i128::from(a.lo) * i128::from(b.hi),
                i128::from(a.hi) * i128::from(b.lo),
                i128::from(a.hi) * i128::from(b.hi),
            ];
            in_i64(*corners.iter().min().unwrap(), *corners.iter().max().unwrap())
        }
        Neg(a) => !a.contains(i64::MIN),
        Div(a, b) => !(b.contains(0) || (a.contains(i64::MIN) && b.contains(-1))),
        Index { index, length } => length.lo >= 0 && index.lo >= 0 && index.hi < length.lo,
        Unsupported => return Outcome::Unsupported,
    };
    if safe { Outcome::ModelSafe } else { Outcome::Unknown }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Policy {
    Checked,
    Report,
    Require,
    Certify,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Disposition {
    KeepRuntimeCheck,
    CandidateForSourceValidation,
    RequiredProofMissing,
    CertificationMissing,
}

// The reference decision never authorizes code generation or check elision.
// Source validation and certificate authentication are deliberately not modeled.
pub fn disposition(policy: Policy, result: Outcome) -> Disposition {
    use Disposition::*;
    match (policy, result) {
        (Policy::Certify, _) => CertificationMissing,
        (_, Outcome::ModelSafe) => CandidateForSourceValidation,
        (Policy::Require, _) => RequiredProofMissing,
        (Policy::Checked | Policy::Report, _) => KeepRuntimeCheck,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn iv(lo: i64, hi: i64) -> Interval {
        Interval::new(lo, hi).unwrap()
    }

    #[test]
    fn malformed_interval_is_not_vacuously_safe() {
        assert_eq!(Interval::new(2, 1), None);
        assert_eq!(Interval::new(i64::MAX, i64::MIN), None);
    }

    #[test]
    fn add_and_sub_extrema_and_order() {
        assert_eq!(classify(Obligation::Add(iv(1, 5), iv(2, 9))), Outcome::ModelSafe);
        assert_eq!(classify(Obligation::Add(iv(i64::MAX, i64::MAX), iv(0, 1))), Outcome::Unknown);
        assert_eq!(classify(Obligation::Sub(iv(i64::MIN, i64::MIN), iv(0, 1))), Outcome::Unknown);
        assert_eq!(classify(Obligation::Sub(iv(0, 0), iv(i64::MIN, i64::MIN))), Outcome::Unknown);
        assert_eq!(classify(Obligation::Sub(iv(i64::MIN, i64::MIN), iv(0, 0))), Outcome::ModelSafe);
    }

    #[test]
    fn multiplication_all_corners() {
        assert_eq!(classify(Obligation::Mul(iv(-5, 2), iv(-3, 7))), Outcome::ModelSafe);
        assert_eq!(classify(Obligation::Mul(Interval::full(), iv(0, 0))), Outcome::ModelSafe);
        assert_eq!(classify(Obligation::Mul(iv(i64::MIN, -1), iv(-1, 0))), Outcome::Unknown);
        assert_eq!(classify(Obligation::Mul(iv(i64::MIN, i64::MAX), iv(2, 2))), Outcome::Unknown);
    }

    #[test]
    fn division_and_negation_distinguish_hazards() {
        assert_eq!(classify(Obligation::Div(Interval::full(), iv(1, 9))), Outcome::ModelSafe);
        assert_eq!(classify(Obligation::Div(Interval::full(), iv(-1, -1))), Outcome::Unknown);
        assert_eq!(classify(Obligation::Div(iv(i64::MIN + 1, 0), iv(-1, -1))), Outcome::ModelSafe);
        assert_eq!(classify(Obligation::Div(iv(1, 2), iv(-1, 1))), Outcome::Unknown);
        assert_eq!(classify(Obligation::Neg(iv(i64::MIN, 0))), Outcome::Unknown);
        assert_eq!(classify(Obligation::Neg(iv(i64::MIN + 1, i64::MAX))), Outcome::ModelSafe);
    }

    #[test]
    fn index_uses_smallest_length_and_strict_upper_bound() {
        let check = |i, l| classify(Obligation::Index { index: i, length: l });
        assert_eq!(check(iv(0, 4), iv(5, 10)), Outcome::ModelSafe);
        assert_eq!(check(iv(0, 5), iv(5, 10)), Outcome::Unknown);
        assert_eq!(check(iv(-1, 0), iv(5, 10)), Outcome::Unknown);
        assert_eq!(check(iv(0, 0), iv(0, 10)), Outcome::Unknown);
        assert_eq!(check(iv(0, 0), iv(-1, 10)), Outcome::Unknown);
    }

    #[test]
    fn policies_cannot_promote_missing_or_model_only_evidence() {
        use Disposition::*;
        for missing in [Outcome::Unknown, Outcome::Unsupported] {
            assert_eq!(disposition(Policy::Checked, missing), KeepRuntimeCheck);
            assert_eq!(disposition(Policy::Report, missing), KeepRuntimeCheck);
            assert_eq!(disposition(Policy::Require, missing), RequiredProofMissing);
        }
        for outcome in [Outcome::ModelSafe, Outcome::Unknown, Outcome::Unsupported] {
            assert_eq!(disposition(Policy::Certify, outcome), CertificationMissing);
        }
        assert_eq!(disposition(Policy::Require, Outcome::ModelSafe), CandidateForSourceValidation);
        assert_eq!(classify(Obligation::Unsupported), Outcome::Unsupported);
    }

    #[test]
    fn interval_oracle_checks_every_pair_of_boundary_intervals() {
        let points = [i64::MIN, i64::MIN + 1, -2, -1, 0, 1, 2, i64::MAX - 1, i64::MAX];
        let ranges: Vec<_> = points.iter().flat_map(|&lo| {
            points.iter().copied().filter(move |&hi| lo <= hi).map(move |hi| iv(lo, hi))
        }).collect();
        for &a in &ranges {
            for &b in &ranges {
                for x in points.into_iter().filter(|&x| a.contains(x)) {
                    for y in points.into_iter().filter(|&y| b.contains(y)) {
                        for (obligation, valid) in [
                            (Obligation::Add(a, b), x.checked_add(y).is_some()),
                            (Obligation::Sub(a, b), x.checked_sub(y).is_some()),
                            (Obligation::Mul(a, b), x.checked_mul(y).is_some()),
                            (Obligation::Div(a, b), x.checked_div(y).is_some()),
                            (Obligation::Index { index: a, length: b }, x >= 0 && x < y),
                        ] {
                            assert!(classify(obligation) != Outcome::ModelSafe || valid,
                                "{obligation:?} falsely admitted {x}, {y}");
                        }
                    }
                }
            }
        }
    }
}
