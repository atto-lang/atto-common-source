; MODEL_ONLY: arbitrary positive registry capacity, one retained generation's
; pin count and aggregate debt. Serialized abstract operations; no heap,
; weak-memory, physical acknowledgement, or implementation refinement claim.
(set-logic QF_LIA)
(declare-const cap Int)
(declare-const size Int)
(declare-const epoch Int)
(declare-const pins Int)
(declare-const debt Int)
(declare-const closed Bool)
(declare-const expected Int)
(declare-const fresh Bool)
(declare-const allocated Bool)
(define-fun inv ((s Int) (e Int) (p Int) (d Int)) Bool
  (and (<= 1 s) (<= s cap) (= e s) (<= 0 p) (<= p d)))
(define-fun publish () Bool
  (and (not closed) (= expected epoch) (< size cap) fresh allocated))
(define-fun ns () Int (ite publish (+ size 1) size))
(define-fun ne () Int (ite publish (+ epoch 1) epoch))
(assert (inv size epoch pins debt))
; Inductive publication preserves bounded registry and existing debt.
(push) (assert (not (inv ns ne pins debt))) (check-sat) (pop)
; Denied publication cannot change the active epoch or registry size.
(push) (assert (not publish)) (assert (or (distinct ns size) (distinct ne epoch))) (check-sat) (pop)
; Successful publication advances exactly one generation.
(push) (assert publish) (assert (or (distinct ne (+ epoch 1)) (distinct ns (+ size 1)))) (check-sat) (pop)
; Acquisition of a retained pin preserves aggregate debt conservation bound.
(push) (assert (not (inv size epoch (+ pins 1) (+ debt 1)))) (check-sat) (pop)
; Exact pin release requires positive pin count and preserves bound.
(push) (assert (> pins 0)) (assert (not (inv size epoch (- pins 1) (- debt 1)))) (check-sat) (pop)
; Zero aggregate debt implies zero tracked pins.
(push) (assert (= debt 0)) (assert (distinct pins 0)) (check-sat) (pop)
; Closing admission cannot make publication succeed.
(push) (assert closed) (assert publish) (check-sat) (pop)
; Allocation failure cannot make publication succeed.
(push) (assert (not allocated)) (assert publish) (check-sat) (pop)
; Positive publication witness (guards are not contradictory).
(push) (assert publish) (check-sat) (pop)
; Negative control: remove allocation guard, permit failed allocation.
(push) (assert (not closed)) (assert (= expected epoch)) (assert (< size cap)) (assert fresh) (assert (not allocated)) (check-sat) (pop)
; Negative control: remove capacity guard, overflow full registry.
(push) (assert (not closed)) (assert (= expected epoch)) (assert (= size cap)) (assert fresh) (assert allocated) (assert (> (+ size 1) cap)) (check-sat) (pop)
; Negative control: release without pin guard violates nonnegativity.
(push) (assert (= pins 0)) (assert (not (inv size epoch (- pins 1) (- debt 1)))) (check-sat) (pop)
