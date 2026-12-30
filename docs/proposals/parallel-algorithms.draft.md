# Portable vectorized and structured parallel algorithms

Draft; NOT_EXECUTED.

Inspired by C++ execution policies and parallel algorithms. Reuse existing task, CPU/GPU and actor facilities; specify deterministic reductions where requested, cancellation, effect restrictions, disjoint mutable partitions and scalar fallback. Test empty inputs, uneven partitions, overflow, floating point policy and differential results.

Acceptance: explicit target support, independent reference fixtures, exact-head execution and documented proof assumptions.

Tracking: https://github.com/atto-lang/atto-common-source/issues/460
