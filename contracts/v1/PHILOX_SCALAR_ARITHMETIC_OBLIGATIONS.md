# Scalar Philox arithmetic obligations (candidate, host only)

Source blob: 0b0572e94c83458653f163072118d4ed4bd72964.
This establishes arithmetic identities for admitted words, not compiler refinement.

Let B=65536, M=B^2, and x=xh*B+xl, y=yh*B+yl with all four limbs in [0,B-1].
Write xl*yl=q0*B+r0 and xh*yl+xl*yh+q0=q1*B+r1 using Euclidean division.
Then x*y=(xh*yh+q1)*B^2+r1*B+r0. The high and low word functions return
xh*yh+q1 and r1*B+r0 respectively. Since 0<=r0,r1<B and x*y<M^2,
both results are in [0,M-1], and the decomposition is exact.
The expanded polynomial residual under the two quotient/remainder identities
was checked to be zero using local SymPy. This is not a solver certificate.

Bounds: each limb product <=4294836225; the middle sum <=8589737984;
the high word <=4294967295; the low word <=4294967295.
The sum of two admitted words <=8589934590. All fit signed i64.
The arithmetic XOR uses each binary digit independently: parity of the sum
of three digits gives the XOR digit, and the weighted sum is <=M-1.
By induction each of the ten rounds preserves the admitted word domain.
No multiplication of two full 32-bit words is required by the guest source.

Host arithmetic comparisons performed independently of the guest compiler:
10144 full-width multiplication cases (144 boundary pairs and 10000 seeded pairs);
1728 XOR boundary triples; third published Philox known-answer block passed.
The first two known-answer blocks passed the earlier equivalent host arithmetic check.
Guest compilation, runtime stream ownership, lockfile pinning, and performance remain unqualified.
