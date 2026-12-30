; Abstract four-unit diamond build transaction. Not a compiler refinement.
(set-logic QF_BV)
(declare-const old (_ BitVec 32))
(declare-const candidate (_ BitVec 32))
(declare-const revision (_ BitVec 8))
(declare-const current (_ BitVec 8))
(declare-const done (_ BitVec 4))
(declare-const failed Bool)
(declare-const cancelled Bool)
; bits 0=leaf, 1=left, 2=right, 3=root
(define-fun closed ((m (_ BitVec 4))) Bool
  (and
       (=> (not (= (bvand m #x6) #x0)) (= (bvand m #x1) #x1))
       (=> (= (bvand m #x8) #x8) (= (bvand m #x7) #x7))))
(define-fun admit () Bool
  (and (= revision current) (= done #xf) (closed done) (not failed) (not cancelled)))
(define-fun published () (_ BitVec 32) (ite admit candidate old))
; A stale revision cannot publish.
(push)
(assert (not (= revision current)))
(assert (not (= published old)))
(check-sat)
(pop)
; A partial, failed or cancelled revision cannot publish.
(push)
(assert (or (not (= done #xf)) failed cancelled))
(assert (not (= published old)))
(check-sat)
(pop)
; Legal one-unit completion preserves dependency closure.
(declare-const bit (_ BitVec 4))
(define-fun legal () Bool
  (and (closed done) (= (bvand done bit) #x0)
       (or (= bit #x1)
           (and (or (= bit #x2) (= bit #x4)) (= (bvand done #x1) #x1))
           (and (= bit #x8) (= (bvand done #x7) #x7)))))
(push)
(assert legal)
(assert (not (closed (bvor done bit))))
(check-sat)
(pop)
; Positive witness: a complete current successful build can change publication.
(push)
(assert (= revision current))
(assert (= done #xf))
(assert (not failed))
(assert (not cancelled))
(assert (not (= old candidate)))
(assert (= published candidate))
(check-sat)
(pop)
