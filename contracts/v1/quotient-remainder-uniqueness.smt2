; Uniqueness of mathematical quotient/remainder with positive divisor magnitude.
; Applies to unsigned restoring division before signed restoration.
(set-logic QF_NIA)
(declare-const a Int)
(declare-const d Int)
(declare-const q1 Int)
(declare-const r1 Int)
(declare-const q2 Int)
(declare-const r2 Int)
(assert (>= a 0))
(assert (> d 0))
(assert (>= q1 0))
(assert (>= q2 0))
(assert (= a (+ (* q1 d) r1)))
(assert (= a (+ (* q2 d) r2)))
(assert (and (>= r1 0) (< r1 d)))
(assert (>= r2 0))
; Any second canonical result is identical.
(push)(assert (< r2 d))(assert (or (distinct q1 q2) (distinct r1 r2)))(check-sat)(pop)
; Permitting a remainder equal to the divisor admits ambiguous reconstruction.
(push)(assert (= r2 d))(assert (distinct q1 q2))(check-sat)(pop)
