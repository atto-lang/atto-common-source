; Single serialized owner, fixed issuer; unsigned 64-bit ticket exhaustion.
; State: last issued ticket n, active loan a. No reset within issuer.
(set-logic QF_BV)
(declare-const n (_ BitVec 64))
(declare-const a Bool)
(declare-const owner Bool)
(declare-const op (_ BitVec 2)) ; 0 borrow, 1 read, 2 release, 3 other
(declare-const token (_ BitVec 64))
(define-fun zero () (_ BitVec 64) #x0000000000000000)
(define-fun one () (_ BitVec 64) #x0000000000000001)
(define-fun maximum () (_ BitVec 64) #xffffffffffffffff)
(define-fun borrow () Bool (and owner (= op #b00) (not a) (distinct n maximum)))
(define-fun read-ok () Bool (and owner (= op #b01) a (= token n)))
(define-fun release () Bool (and owner (= op #b10) a (= token n)))
(define-fun next-n () (_ BitVec 64) (ite borrow (bvadd n one) n))
(define-fun next-a () Bool (ite borrow true (ite release false a)))
(define-fun invariant ((x (_ BitVec 64)) (live Bool)) Bool (=> live (distinct x zero)))
(assert (invariant n a))
; Initial invariant, inductive preservation, no rollover, exhaustion denial.
(push) (assert (not (invariant zero false))) (check-sat) (pop)
(push) (assert (not (invariant next-n next-a))) (check-sat) (pop)
(push) (assert (bvult next-n n)) (check-sat) (pop)
(push) (assert (= n maximum)) (assert borrow) (check-sat) (pop)
; No overlapping loans, foreign acceptance, stale reads/releases or denied changes.
(push) (assert a) (assert borrow) (check-sat) (pop)
(push) (assert (not owner)) (assert (or borrow read-ok release)) (check-sat) (pop)
(push) (assert (bvult token n)) (assert (or read-ok release)) (check-sat) (pop)
(push) (assert (not (or borrow release))) (assert (or (distinct next-n n) (distinct next-a a))) (check-sat) (pop)
; Positive control: final ticket may be issued once, remains valid while live.
(push) (assert owner) (assert (= op #b00)) (assert (not a)) (assert (= n (bvsub maximum one))) (assert borrow) (assert (= next-n maximum)) (assert next-a) (check-sat) (pop)
; Mutants: wrapping increment, overlapping borrow, missing exact ticket, missing owner.
(push) (assert owner) (assert (= op #b00)) (assert (not a)) (assert (= n maximum)) (assert (= (bvadd n one) zero)) (assert (not borrow)) (check-sat) (pop)
(push) (assert owner) (assert (= op #b00)) (assert a) (assert (distinct n maximum)) (assert (not borrow)) (check-sat) (pop)
(push) (assert owner) (assert (= op #b01)) (assert a) (assert (bvult token n)) (assert (not read-ok)) (check-sat) (pop)
(push) (assert (not owner)) (assert (= op #b10)) (assert a) (assert (= token n)) (assert (not release)) (check-sat) (pop)
