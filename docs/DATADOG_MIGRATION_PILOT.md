# Draft: incremental query cost and equivalence

Build on open #181 (reverse-edge query validation); do not introduce a second invalidation implementation. Instrument query evaluations, cache hits, dependency edge count and invalidated nodes separately from wall time. Use versioned source/config/compiler/target identity; an unchanged timestamp is not a valid cache key. Record absence dependencies and failed lookups so creation/deletion invalidates them. Publish snapshots atomically after successful validation; cancelled work cannot publish partial state.

## Differential test matrix
For leaf-body edit, public signature change, new unresolved import resolution, deleted module, cyclic import edge change, target flag change and unchanged input, compare normalized diagnostics and typed facts to a clean rebuild. Validate affected reverse reachability against an independent bounded reference, including cycles, and assert no stale result from a previous snapshot. Prove reuse only for queries whose observed dependencies are unchanged. Do not count a cache hit as correctness evidence.

Acceptance: integrate counters and replay fixtures into the existing query workstream after reviewing #181; report cold/warm work counts and exact-head executed tests. No performance or guest claim.
