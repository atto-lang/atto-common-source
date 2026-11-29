; Bounded single-writer publication model, one transaction, five steps.
; States: 0 old durable, 1 staged unsynced, 2 staged synced,
; 3 renamed (directory not synced), 4 durable new, 5 recovered old,
; 6 recovered new. Crash after rename but before directory sync may recover
; either complete generation. No claim about an arbitrary filesystem.
(set-logic QF_LIA)
(define-fun step ((a Int) (b Int)) Bool
  (or (and (= a 0) (or (= b 1) (= b 5)))
      (and (= a 1) (or (= b 2) (= b 5)))
      (and (= a 2) (or (= b 3) (= b 5)))
      (and (= a 3) (or (= b 4) (= b 5) (= b 6)))
      (and (= a 4) (or (= b 4) (= b 6)))
      (and (= a 5) (= b 5))
      (and (= a 6) (= b 6))))
(declare-const s0 Int)
(declare-const s1 Int)
(declare-const s2 Int)
(declare-const s3 Int)
(declare-const s4 Int)
(declare-const s5 Int)
(assert (= s0 0))
(assert (and (step s0 s1) (step s1 s2) (step s2 s3) (step s3 s4) (step s4 s5)))
; New recovery cannot occur before rename.
(push)
(assert (= s2 6))
(check-sat)
(pop)
; New recovery cannot occur after a pre-rename terminal recovery.
(push)
(assert (and (= s2 5) (= s5 6)))
(check-sat)
(pop)
; A completed directory sync cannot recover old.
(push)
(assert (and (= s4 4) (= s5 5)))
(check-sat)
(pop)
; All terminal outcomes stay within the enumerated complete generations.
(push)
(assert (or (< s5 0) (> s5 6)))
(check-sat)
(pop)
; Both allowed outcomes after rename, before directory sync, are reachable.
(push)
(assert (and (= s3 3) (= s4 5)))
(check-sat)
(pop)
(push)
(assert (and (= s3 3) (= s4 6)))
(check-sat)
(pop)
; A durable commit can recover new.
(push)
(assert (and (= s4 4) (= s5 6)))
(check-sat)
(pop)
