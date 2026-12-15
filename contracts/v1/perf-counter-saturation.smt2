; Reference invariant only, no backend implementation refinement.
(set-logic QF_LIA)
(declare-const truth Int)
(declare-const admitted Bool)
(declare-const other Int)
(define-fun M () Int 18446744073709551615)
(assert (>= truth 0))
(assert (and (>= other 0) (<= other M)))
(define-fun clip ((n Int)) Int (ite (> n M) M n))
(define-fun c () Int (clip truth))
(define-fun sticky () Bool (> truth M))
(define-fun truth2 () Int (+ truth (ite admitted 1 0)))
(define-fun c2 () Int (ite (and admitted (< c M)) (+ c 1) c))
(define-fun sticky2 () Bool (or sticky (and admitted (= c M))))
; Inductive preservation of mathematical count projection.
(push)(assert (distinct c2 (clip truth2)))(check-sat)(pop)
(push)(assert (distinct sticky2 (> truth2 M)))(check-sat)(pop)
; Rejecting an observation cannot change the selected counter.
(push)(assert (not admitted))(assert (or (distinct c2 c) (distinct sticky2 sticky)))(check-sat)(pop)
; Reaching MAX exactly is still exact.
(push)(assert admitted)(assert (= truth (- M 1)))(assert (not (and (= c2 M) (not sticky2))))(check-sat)(pop)
; Once saturated, the count and lower-bound marker stay saturated.
(push)(assert sticky)(assert (not (and (= c2 M) sticky2)))(check-sat)(pop)
; Mutations: early saturation, wrapping, resetting sticky on rejection.
(push)(assert admitted)(assert (= truth (- M 1)))(assert (distinct (= c2 M) sticky2))(check-sat)(pop)
(push)(assert admitted)(assert (= c M))(assert (distinct 0 c2))(check-sat)(pop)
(push)(assert sticky)(assert (not admitted))(assert sticky2)(check-sat)(pop)
