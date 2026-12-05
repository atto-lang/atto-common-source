; Portable mathematical model, not extracted from compiler IR.
(set-logic ALL)
(set-option :timeout 10000)
(declare-datatypes () ((State (state (a Int) (b Int) (c Int) (n Int) (s Int)))))
(declare-datatypes () ((Pair (pair (left State) (right State)))))
(define-fun sample ((x Int)) Bool (and (<= (- 32768) x) (<= x 32767)))
(define-fun zero () State (state 0 0 0 0 0))
(define-fun valid ((v State)) Bool
  (and (<= 0 (n v)) (<= (n v) 3) (sample (a v)) (sample (b v)) (sample (c v))
       (=> (= (n v) 0) (= (a v) 0)) (=> (<= (n v) 1) (= (b v) 0))
       (=> (<= (n v) 2) (= (c v) 0)) (= (s v) (+ (a v) (b v) (c v)))))
(define-fun step ((v State) (m Int)) State
  (ite (= m (- 65536)) zero
    (ite (not (sample m)) v
      (ite (= (n v) 0) (state m 0 0 1 m)
        (ite (= (n v) 1) (state (a v) m 0 2 (+ (s v) m))
          (ite (= (n v) 2) (state (a v) (b v) m 3 (+ (s v) m))
            (state (b v) (c v) m 3 (+ (- (s v) (a v)) m))))))))
(define-fun avg ((v State)) Int
  (ite (= (n v) 1) (s v)
    (ite (= (n v) 2)
      (ite (< (s v) 0) (- (div (- (s v)) 2)) (div (s v) 2))
      (ite (< (s v) 0) (- (div (- (s v)) 3)) (div (s v) 3)))))
(define-fun reply ((v State) (m Int)) Int
  (ite (= m (- 65536)) 65536 (ite (not (sample m)) 65537 (avg (step v m)))))
(define-fun L ((p Pair) (m Int)) Pair (pair (step (left p) m) (right p)))
(define-fun R ((p Pair) (m Int)) Pair (pair (left p) (step (right p) m)))
(declare-const p Pair)
(declare-const x Int)
(declare-const y Int)
(assert (and (valid (left p)) (valid (right p))))
; Expected UNSAT: a left dispatch preserves right state and vice versa.
(push)
(assert (distinct (right (L p x)) (right p)))
(check-sat)
(pop)
(push)
(assert (distinct (left (R p y)) (left p)))
(check-sat)
(pop)
; Expected UNSAT: disjoint dispatches commute (including invalid and reset).
(push)
(assert (distinct (R (L p x) y) (L (R p y) x)))
(check-sat)
(pop)
; Expected UNSAT: the per-actor reply cannot depend on the other's dispatch.
(push)
(assert (distinct (reply (left (R p y)) x) (reply (left p) x)))
(check-sat)
(pop)
(push)
(assert (distinct (reply (right (L p x)) y) (reply (right p) y)))
(check-sat)
(pop)
; Expected UNSAT: arbitrary dispatch preserves both local state invariants.
(push)
(assert (not (and (valid (left (R (L p x) y))) (valid (right (R (L p x) y))))))
(check-sat)
(pop)
; Expected SAT: intentionally shared-state write corrupts the other actor.
(push)
(assert (distinct (step (left p) x) (right p)))
(check-sat)
(pop)
; Expected SAT: reading the other actor's state can alter a reply.
(push)
(assert (distinct (reply (left p) x) (reply (right p) x)))
(check-sat)
(pop)
; Expected SAT: two dispatches to the same actor cannot be freely reordered.
(push)
(assert (distinct (step (step (left p) x) y) (step (step (left p) y) x)))
(check-sat)
(pop)
