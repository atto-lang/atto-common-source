; MODEL_ONLY: serialized durable scope allocation; no proof of storage or compiler refinement.
; A restart must allocate a never-reused scope before any new admission.
(set-logic QF_LIA)
(define-fun MAX () Int 9223372036854775807)
(declare-const s Int) ; durable session scope
(declare-const e Int) ; source epoch within scope
(declare-const g Int) ; publication generation within scope
(declare-const p Int) ; published epoch, -1 absent
(declare-const cs Int) ; captured scope
(declare-const ce Int) ; captured epoch
(declare-const cg Int) ; captured generation
(declare-const a Int) ; 0 edit, 1 publish, 2 restart, 3 no-op
(declare-const durable Bool) ; allocation committed before restart is visible
(define-fun inv ((x Int) (y Int) (z Int) (q Int)) Bool
  (and (<= 1 x MAX) (<= 0 y MAX) (<= 0 z MAX)
       (<= (- 1) q y) (= (= z 0) (= q (- 1)))))
(define-fun fresh ((x Int) (y Int) (z Int)) Bool
  (and (= cs x) (= ce y) (= cg z)))
(assert (inv s e g p))
(assert (and (<= 1 cs s) (<= 0 ce MAX) (<= 0 cg MAX) (<= 0 a 3)))
(assert (=> (= cs s) (and (<= ce e) (<= cg g))))
(define-fun restarted () Bool (and (= a 2) durable (< s MAX)))
(define-fun admitted () Bool (and (= a 1) (fresh s e g) (< g MAX)))
(define-fun ns () Int (ite restarted (+ s 1) s))
(define-fun ne () Int (ite restarted 0 (ite (and (= a 0) (< e MAX)) (+ e 1) e)))
(define-fun ng () Int (ite restarted 0 (ite admitted (+ g 1) g)))
(define-fun np () Int (ite restarted (- 1) (ite admitted ce p)))
; 1 Initial state.
(push)
(assert (not (inv 1 0 0 (- 1))))
(check-sat)
(pop)
; 2 State invariant preserved.
(push)
(assert (not (inv ns ne ng np)))
(check-sat)
(pop)
; 3 Historical token ordering preserved.
(push)
(assert (not (and (<= cs ns) (=> (= cs ns) (and (<= ce ne) (<= cg ng))))))
(check-sat)
(pop)
; 4 An already stale historical token cannot become fresh.
(push)
(assert (not (fresh s e g)))
(assert (fresh ns ne ng))
(check-sat)
(pop)
; 5 No old token becomes fresh across a successful restart.
(push)
(assert restarted)
(assert (fresh ns ne ng))
(check-sat)
(pop)
; 6 Successful restart clears publication and resets counters.
(push)
(assert restarted)
(assert (or (distinct ns (+ s 1)) (distinct ne 0) (distinct ng 0) (distinct np (- 1))))
(check-sat)
(pop)
; 7 Failed/exhausted restart changes no state.
(push)
(assert (= a 2))
(assert (not restarted))
(assert (or (distinct ns s) (distinct ne e) (distinct ng g) (distinct np p)))
(check-sat)
(pop)
; 8 Old-scope publication cannot mutate committed state.
(push)
(assert (= a 1))
(assert (< cs s))
(assert (or (distinct ns s) (distinct ne e) (distinct ng g) (distinct np p)))
(check-sat)
(pop)
; 9 Once admitted, the same token cannot publish again.
(push)
(assert admitted)
(assert (fresh ns ne ng))
(check-sat)
(pop)
; 10 Scope never decreases or wraps.
(push)
(assert (or (< ns s) (> ns MAX)))
(check-sat)
(pop)
; Mutant 1: ignoring scope accepts historical zero counters after restart.
(push)
(assert restarted)
(assert (= ce ne))
(assert (= cg ng))
(assert (distinct cs ns))
(check-sat)
(pop)
; Mutant 2: reusing the old scope on restart admits a historical zero token.
(push)
(assert restarted)
(assert (= cs s))
(assert (= ce 0))
(assert (= cg 0))
(check-sat)
(pop)
; Mutant 3: skipping durable allocation allows restart without committed authority.
(push)
(assert (= a 2))
(assert (not durable))
(assert (< s MAX))
(check-sat)
(pop)
; Mutant 4: allowing scope saturation to wrap into an earlier scope.
(push)
(assert (= a 2))
(assert (= s MAX))
(assert durable)
(assert (= cs 1))
(assert (= ce 0))
(assert (= cg 0))
(check-sat)
(pop)
