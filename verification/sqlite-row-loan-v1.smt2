; Abstract, serialized owner/statement/row-loan model. No native refinement claim.
(set-logic QF_LIA)
; 0 closed, 1 connection, 2 statement/no row, 3 row ready, 4 active row loan.
; Ticket is monotonic over the lifetime of the runtime issuer. No wrap/reuse.
(declare-const p Int)
(declare-const t Int)
(declare-const q Int)
(declare-const u Int)
(declare-const op Int)
(declare-const presented Int)
(declare-const owner_ok Bool)
(define-fun inv ((phase Int) (ticket Int)) Bool
  (and (<= 0 phase) (<= phase 4) (<= 0 ticket)
       (=> (= phase 4) (> ticket 0))))
; op: open, prepare, step(row), step(done), borrow, release, finalize,
; close, suspend, read. All denied requests stutter, with no publication.
(define-fun admitted () Bool
  (and owner_ok
    (or (and (= op 0) (= p 0))
        (and (= op 1) (= p 1))
        (and (= op 2) (or (= p 2) (= p 3)))
        (and (= op 3) (or (= p 2) (= p 3)))
        (and (= op 4) (= p 3))
        (and (= op 5) (= p 4) (= presented t))
        (and (= op 6) (or (= p 2) (= p 3)))
        (and (= op 7) (= p 1))
        (and (= op 8) (not (= p 4)))
        (and (= op 9) (= p 4) (= presented t)))))
(define-fun next_phase () Int
  (ite admitted
    (ite (= op 0) 1 (ite (= op 1) 2 (ite (= op 2) 3
    (ite (= op 3) 2 (ite (= op 4) 4 (ite (= op 5) 3
    (ite (= op 6) 1 (ite (= op 7) 0 p)))))))) p))
(define-fun next_ticket () Int (ite (and admitted (= op 4)) (+ t 1) t))
(assert (inv p t))
(assert (= q next_phase))
(assert (= u next_ticket))
; Initial-state obligation (closed connection, no issued ticket).
(push) (assert (not (inv 0 0))) (check-sat) (pop)
; Inductive invariant preservation.
(push) (assert (not (inv q u))) (check-sat) (pop)
; No foreign request may alter state or be accepted.
(push) (assert (not owner_ok)) (assert (or admitted (not (= p q)) (not (= t u)))) (check-sat) (pop)
; An outstanding loan excludes step/reset-like step(done), finalize, close,
; suspension and a second borrow, independent of ticket or owner.
(push) (assert (= p 4)) (assert (or (= op 2) (= op 3) (= op 4) (= op 6) (= op 7) (= op 8))) (assert admitted) (check-sat) (pop)
; Read or release may never use an older/newer token or an absent loan.
(push) (assert (or (= op 5) (= op 9))) (assert (or (not (= p 4)) (not (= presented t)))) (assert admitted) (check-sat) (pop)
; Tickets never decrease; only a successful borrow increments exactly once.
(push) (assert (or (< u t) (and (not (and admitted (= op 4))) (not (= u t))) (and admitted (= op 4) (not (= u (+ t 1)))))) (check-sat) (pop)
; Positive: legitimate owner can borrow a ready row with new ticket.
(push) (assert owner_ok) (assert (= p 3)) (assert (= op 4)) (assert admitted) (assert (= q 4)) (assert (> u t)) (check-sat) (pop)
; Explicit weakened admission rules; each must admit a denied request.
(define-fun mutant_read () Bool (and owner_ok (= op 9) (= p 4)))
(define-fun mutant_finalize () Bool (and owner_ok (= op 6) (or (= p 2) (= p 3) (= p 4))))
(define-fun mutant_suspend () Bool (and owner_ok (= op 8)))
(define-fun mutant_owner () Bool (and (= op 9) (= p 4) (= presented t)))
(push) (assert mutant_read) (assert (not admitted)) (check-sat) (pop)
(push) (assert mutant_finalize) (assert (not admitted)) (check-sat) (pop)
(push) (assert mutant_suspend) (assert (not admitted)) (check-sat) (pop)
(push) (assert mutant_owner) (assert (not admitted)) (check-sat) (pop)
