; Abstract compositional induction step for finite scalar conditional trees.
; A summary includes exact ordered evaluation trace and result/fault identity.
; Child summaries are arbitrary (not bounded by depth or trace length).
; Assumes deterministic pure leaf/condition summaries and matching condition
; behavior; no source/compiler refinement or mutable effect equivalence claim.
(set-logic ALL)
(declare-datatypes () ((Outcome (value (number (_ BitVec 64))) (fault (identity Int)))))
(declare-datatypes () ((Summary (summary (trace (Seq Int)) (outcome Outcome)))))
(declare-const cond-id Int)
(declare-const cond-fault Bool)
(declare-const cond-value Bool)
(declare-const polarity Bool)
(declare-const l Summary)
(declare-const r Summary)
(declare-const li Summary)
(declare-const ri Summary)
(define-fun prefix () (Seq Int) (seq.unit cond-id))
(define-fun selected ((a Summary) (b Summary)) Summary
  (ite (xor cond-value polarity) a b))
(define-fun join ((a Summary) (b Summary)) Summary
  (ite cond-fault (summary prefix (fault cond-id))
    (summary (seq.++ prefix (trace (selected a b))) (outcome (selected a b)))))
; O1 induction: equal children imply equal parent, including trace and outcome.
(push) (assert (= l li)) (assert (= r ri))
(assert (distinct (join l r) (join li ri))) (check-sat) (pop)
; O2 a failing condition suppresses both arbitrary descendants.
(push) (assert cond-fault)
(assert (distinct (join l r) (summary prefix (fault cond-id)))) (check-sat) (pop)
; O3 left selection: right subtree substitution has no observable effect.
(push) (assert (not cond-fault)) (assert (xor cond-value polarity))
(assert (distinct (join l r) (join l ri))) (check-sat) (pop)
; O4 right selection: left subtree substitution has no observable effect.
(push) (assert (not cond-fault)) (assert (not (xor cond-value polarity)))
(assert (distinct (join l r) (join li r))) (check-sat) (pop)
; O5 selected outcome (including exact fault identity or full-width value).
(push) (assert (not cond-fault))
(assert (distinct (outcome (join l r)) (outcome (selected l r)))) (check-sat) (pop)
; O6 trace is exactly one condition event followed by selected child trace.
(push) (assert (not cond-fault))
(assert (distinct (trace (join l r)) (seq.++ prefix (trace (selected l r))))) (check-sat) (pop)
; O7 a condition fault always wins over a distinct descendant fault.
(push) (assert cond-fault) (assert ((_ is fault) (outcome l)))
(assert (distinct (identity (outcome l)) cond-id))
(assert (= (outcome (join l r)) (outcome l))) (check-sat) (pop)
; C1 wrong polarity can select distinct outcome.
(push) (assert (not cond-fault)) (assert polarity)
(assert (distinct (outcome l) (outcome r)))
(assert (distinct (outcome (join l r)) (outcome (ite cond-value l r)))) (check-sat) (pop)
; C2 eager evaluation can append an unselected trace.
(push) (assert (not cond-fault)) (assert (xor cond-value polarity))
(assert (> (seq.len (trace r)) 0))
(assert (distinct (trace (join l r)) (seq.++ prefix (trace l) (trace r)))) (check-sat) (pop)
; C3 duplicate condition evaluation changes trace.
(push) (assert (not cond-fault))
(assert (distinct (trace (join l r)) (seq.++ prefix prefix (trace (selected l r))))) (check-sat) (pop)
; C4 ignoring condition fault can choose a successful value.
(push) (assert cond-fault) (assert ((_ is value) (outcome (selected l r))))
(assert (distinct (outcome (join l r)) (outcome (selected l r)))) (check-sat) (pop)
