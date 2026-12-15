; MODEL_ONLY: atomic transitions, immutable complete candidate, bounded counters.
; The inductive obligations apply to arbitrary finite histories of this model.
(set-logic QF_LIA)
(define-fun MAX () Int 9223372036854775807)
(declare-const e Int) ; source epoch
(declare-const g Int) ; publication generation
(declare-const p Int) ; published epoch, -1 absent
(declare-const ce Int) ; captured source epoch
(declare-const cg Int) ; captured publication generation
(declare-const action Int) ; 0 edit, 1 publish, 2 read/no-op
(define-fun invariant ((x Int) (y Int) (z Int)) Bool
  (and (<= 0 x MAX) (<= 0 y MAX) (<= (- 1) z x)
       (= (= y 0) (= z (- 1)))))
(assert (invariant e g p))
(assert (and (<= 0 ce e) (<= 0 cg g) (<= 0 action 2)))
(define-fun admitted () Bool (and (= action 1) (= ce e) (= cg g) (< g MAX)))
(define-fun ne () Int (ite (and (= action 0) (< e MAX)) (+ e 1) e))
(define-fun ng () Int (ite admitted (+ g 1) g))
(define-fun np () Int (ite admitted ce p))
; Initial state.
(push)
(assert (not (invariant 0 0 (- 1))))
(check-sat)
(pop)
; Invariant preserved by every modeled step.
(push)
(assert (not (invariant ne ng np)))
(check-sat)
(pop)
; Both clocks monotonic.
(push)
(assert (or (< ne e) (< ng g)))
(check-sat)
(pop)
; Previously stale capture remains stale (induction step).
(push)
(assert (or (< ce e) (< cg g)))
(assert (and (= ce ne) (= cg ng)))
(check-sat)
(pop)
; A stale or exhausted publisher cannot mutate either publication field.
(push)
(assert (= action 1))
(assert (or (distinct ce e) (distinct cg g) (= g MAX)))
(assert (or (distinct ng g) (distinct np p)))
(check-sat)
(pop)
; Accepted publication installs current epoch and advances generation once.
(push)
(assert admitted)
(assert (or (distinct np ne) (distinct ng (+ g 1))))
(check-sat)
(pop)
; Same captured generation cannot admit twice, even if source is unchanged.
(push)
(assert admitted)
(assert (= cg ng))
(check-sat)
(pop)
; Saturated source epoch and generation cannot wrap.
(push)
(assert (or (and (= e MAX) (distinct ne e)) (and (= g MAX) (distinct ng g))))
(check-sat)
(pop)
; Current-reader gate does not return an earlier epoch after an edit.
(push)
(assert (= action 0))
(assert (< e MAX))
(assert (= np ne))
(check-sat)
(pop)
; Negative control 1: omitting source fence admits older source.
(push)
(assert (= action 1))
(assert (< ce e))
(assert (= cg g))
(assert (< g MAX))
(check-sat)
(pop)
; Negative control 2: omitting CAS admits an older generation.
(push)
(assert (= action 1))
(assert (= ce e))
(assert (< cg g MAX))
(check-sat)
(pop)
; Negative control 3: identical content A->B->A does not imply same epoch.
(push)
(assert (= e 2))
(assert (= ce 0))
(assert (= cg g))
(check-sat)
(pop)
; Negative control 4: reader without epoch guard sees stale publication.
(push)
(assert (<= 0 p))
(assert (< p e))
(check-sat)
(pop)
