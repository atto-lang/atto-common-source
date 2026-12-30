# Incremental query cost and equivalence — bounded pilot contract

Build on the existing reverse-edge query validation reference (historical #181); do not introduce a second invalidation implementation. Instrument query evaluations, cache hits, dependency edge count and invalidated nodes separately from wall time. Use versioned source/config/compiler/target identity; an unchanged timestamp is not a valid cache key. Record absence dependencies and failed lookups so creation/deletion invalidates them. Publish snapshots atomically after successful validation; cancelled work cannot publish partial state.

## Differential test matrix
For leaf-body edit, public signature change, new unresolved import resolution, deleted module, cyclic import edge change, target flag change and unchanged input, compare normalized diagnostics and typed facts to a clean rebuild. Validate affected reverse reachability against an independent bounded reference, including cycles, and assert no stale result from a previous snapshot. Prove reuse only for queries whose observed dependencies are unchanged. Do not count a cache hit as correctness evidence.

Acceptance: integrate counters and replay fixtures into the existing query workstream after reviewing #181; report cold/warm work counts and exact-head executed tests. No performance or guest claim.

## Executable reference gates

Three independent bounded host models cover reverse closure (4,096 cases),
dependency scheduling with stale and cancelled completions (46,080 cases),
and completion-order-independent atomic publication (46,080 cases).
The completion oracle derives expected diagnostics and artifacts from the
canonical inputs, not from the implementation being checked. The SMT model
adds three negative obligations and a positive publication witness. These
are abstract gates, not real worker-pool, crash-consistency, performance or
backend-guest evidence. Do not treat this contract as a production implementation.
