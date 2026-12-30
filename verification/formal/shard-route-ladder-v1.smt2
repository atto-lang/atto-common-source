; Division-free shard remainder step of stdlib/core/shard_route.atto.
;
; shard_step(r, b, m) computes x0 = 256 r + b and then eight conditional
; subtractions of m * 2^k, k = 7..0. Obligations (expect unsat x5, sat x3):
;   U1 range:       0 <= x8 < m
;   U2 congruence:  x0 - x8 is m times the ladder quotient q in [0, 255]
;   U3 uniqueness:  x8 equals the Euclidean remainder (mod x0 m)
;   U4 no overflow: every intermediate, and m*128, lies in [0, 2^39)
;   U5 word fold:   the four octet extractions of a word w in [0, 2^32)
;                   (w / 2^24, (w / 2^16) & 255, ...) reassemble w; modelled
;                   with Euclidean div/mod by literal powers of two
;   S1 control:     dropping the m*128 rung admits x8 >= m
;   S2 control:     with r = m (precondition broken) the result can be >= m
;   S3 control:     256 r + b can exceed signed 32 bits (i64 is required)
; Combined with formal/theatre-shard-remainder (octet-step induction), this
; ties the shared module to the unsigned big-endian digest-mod-count golden.
; MODEL_ONLY: certifies the arithmetic, not any backend's emitted code.

(define-fun sub-if-ge ((x Int) (d Int)) Int (ite (>= x d) (- x d) x))
(define-fun bit ((x Int) (d Int)) Int (ite (>= x d) 1 0))

(declare-const r Int)
(declare-const b Int)
(declare-const m Int)
(define-fun pre () Bool (and (<= 1 m 2147483647) (<= 0 r) (< r m) (<= 0 b 255)))

(define-fun x0 () Int (+ (* 256 r) b))
(define-fun x1 () Int (sub-if-ge x0 (* 128 m)))
(define-fun x2 () Int (sub-if-ge x1 (* 64 m)))
(define-fun x3 () Int (sub-if-ge x2 (* 32 m)))
(define-fun x4 () Int (sub-if-ge x3 (* 16 m)))
(define-fun x5 () Int (sub-if-ge x4 (* 8 m)))
(define-fun x6 () Int (sub-if-ge x5 (* 4 m)))
(define-fun x7 () Int (sub-if-ge x6 (* 2 m)))
(define-fun x8 () Int (sub-if-ge x7 m))
(define-fun q () Int
  (+ (* 128 (bit x0 (* 128 m))) (* 64 (bit x1 (* 64 m))) (* 32 (bit x2 (* 32 m)))
     (* 16 (bit x3 (* 16 m))) (* 8 (bit x4 (* 8 m))) (* 4 (bit x5 (* 4 m)))
     (* 2 (bit x6 (* 2 m))) (bit x7 m)))

; U1
(push)
(assert pre)
(assert (not (and (<= 0 x8) (< x8 m))))
(check-sat)
(pop)

; U2 (linear: each rung subtracts a literal multiple of m)
(push)
(assert pre)
(assert (not (and (<= 0 q 255)
                  (= (- x0 x8)
                     (+ (* 128 m (bit x0 (* 128 m))) (* 64 m (bit x1 (* 64 m))) (* 32 m (bit x2 (* 32 m)))
                        (* 16 m (bit x3 (* 16 m))) (* 8 m (bit x4 (* 8 m))) (* 4 m (bit x5 (* 4 m)))
                        (* 2 m (bit x6 (* 2 m))) (* m (bit x7 m)))))))
(check-sat)
(pop)

; U3 uniqueness against Euclidean remainder. The quotient is pinned to the
; ladder's q, so the obligation reduces to linear facts plus x0 = q m + x8.
(push)
(assert pre)
(declare-const qq Int)
(declare-const rr Int)
(assert (= x0 (+ (* qq m) rr)))
(assert (<= 0 rr))
(assert (< rr m))
(assert (not (= rr x8)))
; from U1/U2: x0 = q*m + x8 with 0 <= x8 < m; two Euclidean decompositions
; of the same x0 by the same positive m must coincide.
(assert (= x0 (+ (* q m) x8)))
(check-sat)
(pop)

; U4
(push)
(assert pre)
(define-fun lim () Int 549755813888) ; 2^39
(assert (not (and (< (* 128 m) lim) (<= 0 x0) (< x0 lim) (<= 0 x1) (< x1 lim) (<= 0 x7) (< x7 lim))))
(check-sat)
(pop)

; U5
(push)
(declare-const w Int)
(assert (<= 0 w 4294967295))
(define-fun o3 () Int (div w 16777216))
(define-fun o2 () Int (mod (div w 65536) 256))
(define-fun o1 () Int (mod (div w 256) 256))
(define-fun o0 () Int (mod w 256))
(assert (not (and (<= 0 o3 255) (<= 0 o2 255) (<= 0 o1 255) (<= 0 o0 255)
                  (= w (+ (* 16777216 o3) (* 65536 o2) (* 256 o1) o0)))))
(check-sat)
(pop)

; S1: drop the m*128 rung
(push)
(assert pre)
(define-fun y7 () Int (sub-if-ge (sub-if-ge (sub-if-ge (sub-if-ge (sub-if-ge (sub-if-ge x0 (* 64 m)) (* 32 m)) (* 16 m)) (* 8 m)) (* 4 m)) (* 2 m)))
(assert (>= (sub-if-ge y7 m) m))
(check-sat)
(pop)

; S2: broken precondition r = m
(push)
(assert (<= 1 m 2147483647))
(assert (= r m))
(assert (<= 0 b 255))
(assert (>= x8 m))
(check-sat)
(pop)

; S3: 32-bit intermediate is insufficient
(push)
(assert pre)
(assert (> x0 2147483647))
(check-sat)
(pop)
