# Incremental handle lifecycle — P0 implementation contract

Status: proposed; no compiler qualification. API names are provisional.

## Representation

An affine IncrementalHandle owns a dataset identity, current immutable root, version, epoch, dependency index and bounded allocation domain. Snapshot leases retain immutable roots; staged transactions own unpublished allocations. Dataset identity and epoch are authenticated runtime capabilities, not scalar preflight results. No global cache or tracing GC.

## State transitions

Idle -> Staging -> Validated -> Published; Staging/Validated -> Aborted.
A transaction consumes its publication capability exactly once. Only the owning actor may publish. Begin captures dataset identity, base root/version and epoch. Stage applies typed deltas to private copy-on-write roots and records dependencies. Validate checks cancellation, budget, read-set, base identity and epoch. Publish rechecks these conditions inside the same serialization boundary as the root swap. No suspension between final validation and swap. Abort drops staged roots and releases reservations. Cancellation after publication reports committed, not aborted. Durable variants require atomic journal/root recovery before acknowledging commit.

## Dependencies

Track positive reads, absent keys, range predicates and collection-wide reads. Maintain reverse edges and invalidate transitively; replace dynamic read sets only when publishing the corresponding result. Cycles require explicit fixed-point semantics or rejection. Stable node identities include computation identity and canonical input identity. Hash matches alone are insufficient for equality.

## Delta and snapshots

Delta<T> is a typed operation with checked application and explicit failure. Signed ZSet weights are distinct from nonnegative materialized counts; consolidate by canonical key, remove zero weights, reject overflow atomically. A snapshot retains the exact published root; fork creates a distinct branch identity. Merge requires explicit conflict policy and never silently overwrites the live root.

## Memory

Charge staged nodes, retained roots, reverse edges and auxiliary state against explicit budgets. Reserve before allocation; release on abort and last lease drop. Use acyclic ownership or explicitly managed bounded arenas for graph cycles. Reclamation must not free shared live nodes. No hidden unbounded retention.

## AOT lowering

Generate full and delta entry points, typed state layout, dependency instrumentation and cleanup paths at compile time. Unsupported operators either use a declared full recomputation path or fail compilation under incremental-only policy. No runtime interpretation. Compare published output with independent full recomputation for every accepted delta sequence.

## First executable milestone

Implement one owned handle over a persistent keyed collection with insert, delete, snapshot, stage, commit and abort. Then add dynamic dependency tracking and signed ZSet aggregation. Qualify cancellation before/after commit, stale versions, stale epochs, foreign dataset tokens, absent-key invalidation, budget exhaustion, retained snapshot safety and reclamation. Run exact-head guest tests in single-thread and multithread modes before claiming parity.
