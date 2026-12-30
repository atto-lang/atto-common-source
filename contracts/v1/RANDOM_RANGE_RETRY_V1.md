# Bounded unbiased random range sampling (candidate)

Scope: the portable core range mapping and host-only bounded retry reference.
No RNG engine, entropy source, cryptographic primitive or guest execution is
qualified by this contract. The caller supplies an admitted RNG capability.
Simulation and secure randomness must remain nominally distinct.

For M equiprobable words and integer bound b in [1,M], let q=floor(M/b),
L=qb, r=M-L. The accepted words [0,L) contain exactly q representatives of
each residue modulo b. For independent uniform draws, at attempt j the
probability of returning any given residue is (r/M)^(j-1) * q/M. Summing
over a finite budget k gives the same mass for every residue, and total
failure probability (r/M)^k. Conditional on success the result is uniform.
This argument does not establish independence or entropy quality.

For M=2^32 all admitted arithmetic fits nonnegative signed 64-bit integers:
q*b<=M and floor(x/b)*b<=x<M. Furthermore r<M/2: if b<=M/2 then r<b;
otherwise q=1 and r=M-b<M/2. Therefore the retry-exhaustion probability
is below 2^(-k) for IID uniform words, not for arbitrary or failed providers.
No probability claim replaces the explicit failure result.

Validate bound and budget before drawing; return immediately on acceptance,
invalid word or unavailable entropy. Exhaustion is an error, never a
modulo fallback. The model ceiling k<=64 is a candidate, not an approved
default or a wall-clock bound; providers that can suspend must expose the
existing suspension effect. Failed samples do not roll back entropy or
reuse draws. An actor scheduler must account for the entire operation.

Host evidence: independent finite enumeration of 38,860 complete sequences
for M in {2,4,8}, every b, and k=1..4: 56 domain/bound/budget combinations,
196 success-count comparisons, 188 exhausted sequences. Rust candidate
tests pin these counts. Cross-backend vectors: atto-platform-conformance
PR #1961, contracts/random-range-retry-v1.json. Rust and actual guest
execution remain NOT_EXECUTED pending qualification.
