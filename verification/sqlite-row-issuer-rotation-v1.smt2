; Abstract serialized row-loan identity, fixed owner, trusted monotone issuer rotation.
; Token = (issuer generation, serial). Rotation requires quiescence.
(set-logic QF_BV)
(declare-const g (_ BitVec 64))
(declare-const n (_ BitVec 64))
(declare-const a Bool)
(declare-const owner Bool)
(declare-const op (_ BitVec 3)) ; 0 borrow, 1 read, 2 release, 3 rotate
(declare-const tg (_ BitVec 64))
(declare-const tn (_ BitVec 64))
(define-fun zero () (_ BitVec 64) #x0000000000000000)
(define-fun one () (_ BitVec 64) #x0000000000000001)
(define-fun max () (_ BitVec 64) #xffffffffffffffff)
(define-fun inv ((i (_ BitVec 64)) (s (_ BitVec 64)) (live Bool)) Bool
  (and (distinct i zero) (=> live (distinct s zero))))
(define-fun borrow () Bool (and owner (= op #b000) (not a) (distinct n max)))
(define-fun matching () Bool (and owner a (= tg g) (= tn n)))
(define-fun read-ok () Bool (and (= op #b001) matching))
(define-fun release () Bool (and (= op #b010) matching))
(define-fun rotate () Bool (and owner (= op #b011) (not a) (distinct g max)))
(define-fun gp () (_ BitVec 64) (ite rotate (bvadd g one) g))
(define-fun np () (_ BitVec 64) (ite rotate zero (ite borrow (bvadd n one) n)))
(define-fun ap () Bool (ite borrow true (ite release false a)))
(assert (inv g n a))
(push) (assert (not (inv one zero false))) (check-sat) (pop)
(push) (assert (not (inv gp np ap))) (check-sat) (pop)
; Lexicographic identity frontier never decreases.
(push) (assert (or (bvult gp g) (and (= gp g) (bvult np n)))) (check-sat) (pop)
; A successful issuance or rotation strictly advances the frontier.
(push) (assert (or borrow rotate)) (assert (not (or (bvugt gp g) (and (= gp g) (bvugt np n))))) (check-sat) (pop)
; An active loan cannot be replaced or rotated.
(push) (assert a) (assert (or borrow rotate)) (check-sat) (pop)
; Tokens from any different generation or serial cannot read or release.
(push) (assert (or (distinct tg g) (distinct tn n))) (assert (or read-ok release)) (check-sat) (pop)
; Foreign requests never act, including issuer rotation.
(push) (assert (not owner)) (assert (or borrow read-ok release rotate)) (check-sat) (pop)
; Generation exhaustion is terminal for rotation; serial exhaustion for borrowing.
(push) (assert (or (and (= g max) rotate) (and (= n max) borrow))) (check-sat) (pop)
; Positive: exhausted serial can recover via a new generation when quiescent.
(push) (assert owner) (assert (= op #b011)) (assert (not a)) (assert (= n max)) (assert (distinct g max)) (assert rotate) (assert (= np zero)) (assert (bvugt gp g)) (check-sat) (pop)
; Negative controls: omit generation match, rotate with live loan, wrap generation.
(push) (assert owner) (assert a) (assert (= op #b001)) (assert (= tn n)) (assert (distinct tg g)) (assert (not read-ok)) (check-sat) (pop)
(push) (assert owner) (assert a) (assert (= op #b011)) (assert (distinct g max)) (assert (not rotate)) (check-sat) (pop)
(push) (assert owner) (assert (not a)) (assert (= op #b011)) (assert (= g max)) (assert (= (bvadd g one) zero)) (assert (not rotate)) (check-sat) (pop)
