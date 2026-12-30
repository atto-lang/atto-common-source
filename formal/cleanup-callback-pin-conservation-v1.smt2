; ABSTRACT_CALLBACK_PIN_CONSERVATION_ONLY. Linearized trusted scheduler actions.
; Arbitrary finite callback counts; no thread/atomic memory ordering or code refinement.
(set-logic QF_LIA)
(declare-const issued Int)
(declare-const queued Int)
(declare-const running Int)
(declare-const returned Int)
(declare-const acked Int)
(declare-const phase Int) ; 0 accepting, 1 closing, 2 physically retired
(declare-const drained Bool)
(declare-const op Int) ; 0 issue, 1 enter, 2 return, 3 suppress, 4 ack, 5 close, 6 drain, 7 retire
(define-fun inv ((i Int) (q Int) (r Int) (d Int) (a Int) (p Int) (c Bool)) Bool
  (and (>= q 0) (>= r 0) (>= d 0) (>= a 0) (= i (+ q r d a))
       (<= 0 p) (<= p 2) (=> c (>= p 1))
       (=> (= p 2) (and c (= q 0) (= r 0) (= d 0)))))
(define-fun allowed () Bool
  (or (and (= op 0) (= phase 0))
      (and (= op 1) (= phase 0) (> queued 0))
      (and (= op 2) (> running 0) (< phase 2))
      (and (= op 3) (= phase 1) (> queued 0))
      (and (= op 4) (> returned 0) (< phase 2))
      (and (= op 5) (= phase 0))
      (and (= op 6) (= phase 1) (not drained))
      (and (= op 7) (= phase 1) drained (= queued 0) (= running 0) (= returned 0))))
(define-fun ni () Int (+ issued (ite (= op 0) 1 0)))
(define-fun nq () Int (+ queued (ite (= op 0) 1 (ite (or (= op 1) (= op 3)) (- 1) 0))))
(define-fun nr () Int (+ running (ite (= op 1) 1 (ite (= op 2) (- 1) 0))))
(define-fun nd () Int (+ returned (ite (or (= op 2) (= op 3)) 1 (ite (= op 4) (- 1) 0))))
(define-fun na () Int (+ acked (ite (= op 4) 1 0)))
(define-fun np () Int (ite (= op 5) 1 (ite (= op 7) 2 phase)))
(define-fun nc () Bool (or drained (= op 6)))
(define-fun pins () Int (+ queued running returned))
(define-fun newpins () Int (+ nq nr nd))
; Base case.
(push) (assert (not (inv 0 0 0 0 0 0 false))) (check-sat) (pop)
(assert (inv issued queued running returned acked phase drained))
; Inductive preservation under each allowed transition.
(push) (assert allowed) (assert (not (inv ni nq nr nd na np nc))) (check-sat) (pop)
; Exactly issue/ack change the number of outstanding physical pins.
(push) (assert allowed) (assert (distinct newpins (+ pins (ite (= op 0) 1 (ite (= op 4) (- 1) 0))))) (check-sat) (pop)
; No callback entry or issue after closing starts.
(push) (assert allowed) (assert (>= phase 1)) (assert (or (= op 0) (= op 1))) (check-sat) (pop)
; Retired state is terminal (no admitted action).
(push) (assert (= phase 2)) (assert allowed) (check-sat) (pop)
; A retirement transition requires drained cleanup and all callbacks acknowledged.
(push) (assert allowed) (assert (= op 7)) (assert (or (not drained) (distinct issued acked) (> pins 0))) (check-sat) (pop)
; Mutation: ignoring queued or running callbacks allows premature release.
(push) (assert (= phase 1)) (assert drained) (assert (= returned 0)) (assert (> (+ queued running) 0)) (check-sat) (pop)
; Mutation: treating callback return as acknowledgment frees pins before ack.
(push) (assert (= phase 1)) (assert drained) (assert (= queued 0)) (assert (= running 0)) (assert (> returned 0)) (check-sat) (pop)
; Mutation: ignoring cleanup drain admits a zero-pin, uncleaned context.
(push) (assert (= phase 1)) (assert (not drained)) (assert (= pins 0)) (check-sat) (pop)
