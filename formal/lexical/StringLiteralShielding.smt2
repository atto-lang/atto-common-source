; Abstract lexer modes: normal=0, line=1, block=2, double-string=3, single-string=4, reject=-1.
; Events: line-open=0, block-open=1, block-close=2, double-quote=3, single-quote=4, escape=5, EOL=6, other=7.
; Candidate comment delimiters inside string mode are ordinary data, not lexical events.
(set-logic QF_LIA)
(declare-const m Int)
(declare-const d Int)
(declare-const esc Bool)
(declare-const k Int)
(define-fun state-ok () Bool
 (and (<= 0 m) (<= m 4) (<= 0 d) (<= d 64)
      (=> (= m 2) (and (>= d 1) (<= d 64)))
      (=> (not (= m 2)) (= d 0))
      (=> esc (or (= m 3) (= m 4)))))
(define-fun event-ok () Bool (and (<= 0 k) (<= k 7)))
(define-fun string-mode () Bool (or (= m 3) (= m 4)))
(define-fun matching-quote () Bool (or (and (= m 3) (= k 3)) (and (= m 4) (= k 4))))
(define-fun nm () Int
 (ite string-mode
   (ite esc m (ite (= k 5) m (ite matching-quote 0 m)))
   (ite (= m 0)
     (ite (= k 0) 1 (ite (= k 1) 2 (ite (= k 3) 3 (ite (= k 4) 4 0))))
     (ite (= m 1) (ite (= k 6) 0 1)
       (ite (= m 2)
         (ite (= k 1) (ite (= d 64) (- 1) 2)
           (ite (= k 2) (ite (= d 1) 0 2) 2))
         (- 1))))))
(define-fun nd () Int
 (ite string-mode 0
   (ite (= m 0) (ite (= k 1) 1 0)
     (ite (= m 1) 0
       (ite (= m 2)
         (ite (= k 1) (ite (= d 64) 64 (+ d 1))
           (ite (= k 2) (ite (= d 1) 0 (- d 1)) d)) 0)))))
(define-fun ne () Bool
 (ite string-mode
   (ite esc false (and (= k 5) true)) false))
(define-fun next-ok () Bool
 (or (= nm (- 1))
   (and (<= 0 nm) (<= nm 4) (<= 0 nd) (<= nd 64)
     (=> (= nm 2) (>= nd 1))
     (=> (not (= nm 2)) (= nd 0))
     (=> ne (or (= nm 3) (= nm 4))))))
; Initial state.
(push)
(assert (= m 0)) (assert (= d 0)) (assert (not esc))
(assert (not state-ok))
(check-sat)
(pop)
; Transition preserves state safety or enters explicit over-depth rejection.
(push)
(assert state-ok) (assert event-ok)
(assert (not next-ok))
(check-sat)
(pop)
; Comment delimiters in either string flavor never enter or mutate comment state.
(push)
(assert state-ok) (assert string-mode) (assert (or (= k 0) (= k 1) (= k 2)))
(assert (or (not (= nm m)) (not (= nd 0))))
(check-sat)
(pop)
; Matching quote after an escape cannot terminate the string.
(push)
(assert state-ok) (assert string-mode) (assert esc)
(assert (or (and (= m 3) (= k 3)) (and (= m 4) (= k 4))))
(assert (not (= nm m)))
(assert ne)
(check-sat)
(pop)
; Control: mutant recognizes block opener inside a string.
(push)
(declare-const mutant-m Int)
(assert state-ok) (assert string-mode) (assert (= k 1))
(assert (= mutant-m 2))
(assert (not (= mutant-m nm)))
(check-sat)
(pop)
; Control: mutant allows an escaped matching quote to close.
(push)
(declare-const mutant-m Int)
(assert state-ok) (assert string-mode) (assert esc)
(assert (or (and (= m 3) (= k 3)) (and (= m 4) (= k 4))))
(assert (= mutant-m 0))
(assert (not (= mutant-m nm)))
(check-sat)
(pop)
; Control: mutant lets the opposite quote close the current string.
(push)
(declare-const mutant-m Int)
(assert state-ok) (assert (= m 3)) (assert (= k 4))
(assert (= mutant-m 0))
(assert (not (= mutant-m nm)))
(check-sat)
(pop)
; Control: mutant ignores nested comment open.
(push)
(declare-const mutant-d Int)
(assert state-ok) (assert (= m 2)) (assert (= d 1)) (assert (= k 1))
(assert (= mutant-d d))
(assert (not (= mutant-d nd)))
(check-sat)
(pop)
