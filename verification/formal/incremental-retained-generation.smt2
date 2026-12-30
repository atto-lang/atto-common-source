; Restricted one-generation cache admission and publication model.
; Keys abstract exact source, compiler, target, ABI and configuration.
; Assumes independently validated candidate payload and truthful byte cost.
(set-logic QF_LIA)
(declare-const cap Int)
(declare-const old-key Int)
(declare-const old-cost Int)
(declare-const key Int)
(declare-const cost Int)
(declare-const valid Bool)
(declare-const cold Bool)
(declare-const present Bool)
(assert (and (>= cap 0) (>= cost 1) (>= old-cost 0)
             (<= old-cost cap) (= present (> old-cost 0))))
(define-fun hit () Bool (and valid (not cold) present (= old-key key) (<= cost cap) (= old-cost cost)))
(define-fun next-cost () Int
  (ite (not valid) old-cost (ite (<= cost cap) cost 0)))
(define-fun next-key () Int
  (ite (not valid) old-key (ite (<= cost cap) key 0)))
(push) (assert (or (< next-cost 0) (> next-cost cap))) (check-sat) (pop)
(push) (assert (and (not valid) (or (distinct next-cost old-cost) (distinct next-key old-key) hit))) (check-sat) (pop)
(push) (assert (and cold hit)) (check-sat) (pop)
(push) (assert (and hit (or (not present) (distinct old-key key) (distinct old-cost cost)))) (check-sat) (pop)
(push) (assert (and valid (> cost cap) (or (distinct next-cost 0) hit))) (check-sat) (pop)
(push) (assert (and valid (= cost cap) (or (distinct next-cost cost) (distinct next-key key)))) (check-sat) (pop)
(push) (assert (and (= cap 0) (or (> next-cost 0) hit))) (check-sat) (pop)
(push) (assert (and valid (<= cost cap) (or (distinct next-key key) (distinct next-cost cost)))) (check-sat) (pop)
; Counterexamples to omission of the key, cold, failed-build, and over-budget guards.
(push) (assert (and valid (not cold) present (= old-cost cost) (distinct old-key key))) (check-sat) (pop)
(push) (assert (and valid cold present (= old-key key) (= old-cost cost))) (check-sat) (pop)
(push) (assert (and (not valid) (<= cost cap) (distinct key old-key))) (check-sat) (pop)
(push) (assert (and valid present (> cost cap))) (check-sat) (pop)
