; Unbounded mathematical integer proof obligations for signed i64 count.
(set-logic QF_LIA)
(declare-const n Int)
(declare-const v Int)
(declare-const s Int)
(declare-const f Int)
(assert (and (<= 0 s) (<= s v) (< v n) (<= n 9223372036854775807) (or (= f 0) (= f 1))))
(push)
(assert (not (and (<= 0 (+ s f)) (<= (+ s f) (+ v 1)) (<= (+ v 1) n) (<= (+ v 1) 9223372036854775807))))
(check-sat)
(pop)
; Positive control: admitted state must exist.
(check-sat)
