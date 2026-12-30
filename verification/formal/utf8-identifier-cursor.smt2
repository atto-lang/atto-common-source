; Abstract model of advancing a Unicode-token cursor in a size_t-sized buffer.
; Assumption: strict decoder yields 1..4 bytes within the remaining buffer.
; This is not a proof of the actual C++ decoder or parser.
(set-logic QF_BV)
(declare-const length (_ BitVec 64))
(declare-const at (_ BitVec 64))
(declare-const width (_ BitVec 64))
(define-fun remaining () (_ BitVec 64) (bvsub length at))
(define-fun next () (_ BitVec 64) (bvadd at width))
(define-fun valid () Bool
  (and (bvule at length) (bvuge width (_ bv1 64))
       (bvule width (_ bv4 64)) (bvule width remaining)))
; No wraparound, strict progress, and upper bound for a decoded identifier scalar.
(push)
(assert valid)
(assert (or (bvule next at) (bvugt next length)))
(check-sat)
(pop)
; Remaining byte count strictly decreases on every accepted scalar.
(push)
(assert valid)
(assert (bvuge (bvsub length next) remaining))
(check-sat)
(pop)
; Reading exactly at end cannot admit a positive-width scalar.
(push)
(assert valid)
(assert (= at length))
(check-sat)
(pop)
; Three ASCII bytes of !eq fit whenever the matched prefix fits; the next
; scalar is not consumed by the comparison-token lookahead.
(push)
(assert (bvule at length))
(assert (bvuge remaining (_ bv3 64)))
(assert (or (bvule (bvadd at (_ bv3 64)) at)
            (bvugt (bvadd at (_ bv3 64)) length)))
(check-sat)
(pop)
; Mutant without remaining-length guard can advance past buffer.
(push)
(assert (bvule at length))
(assert (bvuge width (_ bv1 64)))
(assert (bvule width (_ bv4 64)))
(assert (bvugt next length))
(check-sat)
(pop)
; Mutant admitting width zero cannot guarantee progress.
(push)
(assert (bvule at length))
(assert (bvule width remaining))
(assert (= width (_ bv0 64)))
(assert (= next at))
(check-sat)
(pop)
