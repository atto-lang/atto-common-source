; Abstract serialized durable issuer allocator. Crash preserves committed high-water mark.
; Atomic durable commit is assumed, not proved. Published frontier is ghost history.
(set-logic QF_BV)
(declare-const d (_ BitVec 64))
(declare-const h (_ BitVec 64))
(declare-const p (_ BitVec 2)) ; idle, reserved, committed-unpublished, active
(declare-const op (_ BitVec 3)) ; reserve, commit, publish, retire, crash
(declare-const owner Bool)
(define-fun zero () (_ BitVec 64) #x0000000000000000)
(define-fun one () (_ BitVec 64) #x0000000000000001)
(define-fun max () (_ BitVec 64) #xffffffffffffffff)
(define-fun inv ((x (_ BitVec 64)) (y (_ BitVec 64)) (s (_ BitVec 2))) Bool
  (and (bvule y x)
       (=> (= s #b01) (distinct x max))
       (=> (= s #b10) (bvult y x))
       (=> (= s #b11) (and (= y x) (distinct x zero)))))
(define-fun reserve () Bool (and owner (= op #b000) (= p #b00) (distinct d max)))
(define-fun commit () Bool (and owner (= op #b001) (= p #b01)))
(define-fun publish () Bool (and owner (= op #b010) (= p #b10)))
(define-fun retire () Bool (and owner (= op #b011) (= p #b11)))
(define-fun crash () Bool (= op #b100))
(define-fun dp () (_ BitVec 64) (ite commit (bvadd d one) d))
(define-fun hp () (_ BitVec 64) (ite publish d h))
(define-fun pp () (_ BitVec 2)
  (ite crash #b00 (ite reserve #b01 (ite commit #b10 (ite publish #b11 (ite retire #b00 p))))))
(assert (inv d h p))
; Initial state and inductive preservation.
(push) (assert (not (inv zero zero #b00))) (check-sat) (pop)
(push) (assert (not (inv dp hp pp))) (check-sat) (pop)
; Durable frontier never decreases or wraps.
(push) (assert (bvult dp d)) (check-sat) (pop)
; Every publication is strictly newer than all earlier publications.
(push) (assert publish) (assert (bvule d h)) (check-sat) (pop)
; A crash cannot publish, roll back durable identity, or keep an active candidate.
(push) (assert crash) (assert (or publish (distinct dp d) (distinct hp h) (distinct pp #b00))) (check-sat) (pop)
; No new reservation or commit at exhaustion.
(push) (assert (= d max)) (assert (or reserve commit)) (check-sat) (pop)
; Foreign requests cannot allocate, publish or retire.
(push) (assert (not owner)) (assert (or reserve commit publish retire)) (check-sat) (pop)
; No publication before commit; no repeated publication from active state.
(push) (assert (distinct p #b10)) (assert publish) (check-sat) (pop)
; Positive: final committed generation can still be published once.
(push) (assert owner) (assert (= op #b010)) (assert (= p #b10)) (assert (= d max)) (assert publish) (assert (= hp max)) (check-sat) (pop)
; Weakening controls: allow publish before commit, reset durable state on crash,
; or reserve with an exhausted counter. Each violates a safety condition.
(push) (assert owner) (assert (= op #b010)) (assert (= p #b01)) (assert (= d h)) (assert (not publish)) (check-sat) (pop)
(push) (assert crash) (assert (distinct d zero)) (assert (bvult zero d)) (check-sat) (pop)
(push) (assert owner) (assert (= op #b000)) (assert (= p #b00)) (assert (= d max)) (assert (= (bvadd d one) zero)) (assert (not reserve)) (check-sat) (pop)
