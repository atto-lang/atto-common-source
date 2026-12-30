# Shared callable contract IR — Batch 1 reference implementation

Tracks #481 and atto-lang/atto-spec#992–997.

## Status: reference implemented, backends unqualified

`tools/callable-contract-v1.mjs` is an executable, backend-independent
reference for the shared IR. `tests/callable-contract-v1.test.mjs`
(8 tests, `node --test`) and `fixtures/callable-contract-v1.json` exercise
it. This does **not** qualify any backend: Java, Rust, LLVM, .NET,
Cranelift, JS, Forge and Wasmtime still require guest execution evidence
in atto-platform-conformance (#2359). No guest code is emitted here.

## IR dimensions (independent)

- Invocation interval `[min, max]`, `max` in `N | *`. Permission is `max`;
  obligation is `min`, checked **only on successful exits**. Consuming
  means `max <= 1` (permission), not exactly-once. `exactly<N>` requires
  `N >= 1`; `between<M,N>` requires `M <= N`. The earlier draft's
  `min in {0,1}` restriction is superseded: `between<2,4>` is admitted.
- Start, completion and successful completion are distinct counters.
- Capture ownership uses the already-ratified ch.04 canonical forms
  `copy!`, `copy!!`, `take!`, `borrow!`, `share!` — not "pending syntax".
- Escape, concurrency (serial/concurrent/reentrant), scheduling
  (inline/deferred), affinity and suspension are separate fields.
- Retirement: admission fence first, then lease drain, then exactly-once
  capture drop (including zero-call paths). Second `retire()` is a no-op
  request; the drop still happens once. Self-retirement from within an
  invocation is a deadlock diagnostic, not a performed retirement.

## Analysis

CFG interval analysis with hull joins and loop widening (`hi -> *`).
Unknown indirect targets cannot prove exactly-once. Redundant runtime checks may be eliminated after verification (stack allocation / scalar replacement / closure elimination); semantic contracts remain available in compiler and interface metadata (see ccsc-integration-v1.md). runtime synchronisation (lease counter) is introduced only
for concurrent or escaping callables.

## Reconciliation

Legacy common-source #289/#281 and spec #992/#993/#997 were reconciled
into the interval + fence + lease model above; the `min in {0,1}` and
"capture syntax pending" statements in the original drafts are corrected
here and in the updated spec addenda. Full AOT, automatic zero-GC
reclamation, stackless continuations, actor isolation and both guest
scheduling modes are required of consuming backends; this reference
checks both scheduling modes by bounded interleaving exploration.
