; Abstract streaming ASCII comment-state equivalence under CR/LF normalization.
; ch: CR=0, LF=1, slash=2, star=3, other=4; p: none=0, slash=1, star=2.
; No token output, string literals, depth limit, or concrete lexer refinement.
(set-logic QF_LIA)
(declare-const d Int)
(declare-const line Bool)
(declare-const p Int)
(declare-const nd Int)
(declare-const nline Bool)
(declare-const np Int)
(declare-const prior Bool)
(declare-const ch Int)
(define-fun valid ((a Int) (b Bool) (q Int)) Bool
  (and (>= a 0) (>= q 0) (<= q 2)
       (=> b (and (= a 0) (= q 0))) (=> (= a 0) (<= q 1))))
(define-fun inv () Bool
  (and (valid d line p) (= d nd) (= line nline) (= p np)
       (=> prior (and (not line) (= p 0)))))
(define-fun eol ((x Int)) Bool (or (= x 0) (= x 1)))
(define-fun opening ((b Bool) (q Int) (x Int)) Bool
  (and (not b) (= q 1) (= x 3)))
(define-fun closing ((a Int) (q Int) (x Int)) Bool
  (and (> a 0) (= q 2) (= x 2)))
(define-fun start-line ((a Int) (b Bool) (q Int) (x Int)) Bool
  (and (= a 0) (not b) (= q 1) (= x 2)))
(define-fun next-d ((a Int) (b Bool) (q Int) (x Int)) Int
  (ite (opening b q x) (+ a 1) (ite (closing a q x) (- a 1) a)))
(define-fun next-line ((a Int) (b Bool) (q Int) (x Int)) Bool
  (and (not (eol x)) (or b (start-line a b q x))))
(define-fun next-p ((a Int) (b Bool) (q Int) (x Int)) Int
  (ite (or b (eol x) (opening b q x) (closing a q x) (start-line a b q x)) 0
    (ite (= x 2) 1 (ite (and (> a 0) (= x 3)) 2 0))))
(define-fun rd () Int (next-d d line p ch))
(define-fun rl () Bool (next-line d line p ch))
(define-fun rp () Int (next-p d line p ch))
; Normalizer maps CR to LF and suppresses LF immediately after CR.
(define-fun drop-lf () Bool (and prior (= ch 1)))
(define-fun emitted () Int (ite (= ch 0) 1 ch))
(define-fun sd () Int (ite drop-lf nd (next-d nd nline np emitted)))
(define-fun sl () Bool (ite drop-lf nline (next-line nd nline np emitted)))
(define-fun sp () Int (ite drop-lf np (next-p nd nline np emitted)))
(define-fun domain () Bool (and (>= ch 0) (<= ch 4)))
; Initial equivalence.
(push)
(assert (= d 0)) (assert (= nd 0)) (assert (= p 0)) (assert (= np 0))
(assert (not line)) (assert (not nline)) (assert (not prior))
(assert (not inv))
(check-sat)
(pop)
; Inductive preservation for arbitrary depth and every character class.
(push)
(assert inv) (assert domain)
(assert (not (and (valid rd rl rp) (= rd sd) (= rl sl) (= rp sp)
                  (=> (= ch 0) (and (not rl) (= rp 0))))))
(check-sat)
(pop)
; EOF unterminated-block classification agrees.
(push)
(assert inv)
(assert (not (= (> d 0) (> nd 0))))
(check-sat)
(pop)
; Controls: ignore CR inside a line comment; erase CR without resetting
; pending delimiter; omit nested open; collapse nested close to depth zero.
(push)
(assert inv) (assert (= ch 0)) (assert line)
(assert (not (= line sl)))
(check-sat)
(pop)
(push)
(assert inv) (assert (= ch 0)) (assert (> d 0)) (assert (= p 1))
(assert (not (= p sp)))
(check-sat)
(pop)
(push)
(assert inv) (assert (> d 0)) (assert (= p 1)) (assert (= ch 3))
(assert (not (= d sd)))
(check-sat)
(pop)
(push)
(assert inv) (assert (> d 1)) (assert (= p 2)) (assert (= ch 2))
(assert (not (= 0 sd)))
(check-sat)
(pop)
