# Portable distributed solver actor architecture

DRAFT / NOT_EXECUTED. Companion: https://github.com/atto-lang/atto-spec/pull/1049.

Portable Atto application actors for coordinator, worker and independent verifier; fenced leases, bounded queues, incumbent and bound ledger, checkpoint/recovery, cancellation; native adapters only for solver kernels. Demonstrator uses exact rational tiny MILP and independent exhaustive oracle, then 1/2/3 workers and crash injection.

Preserve canonical Atto grammar, full AOT, zero guest GC, stackless continuations, actor isolation and deterministic cleanup. Require exact-head executable evidence and independent oracles; unsupported targets fail closed. Reconcile existing and legacy work before readiness. No implementation or proof claimed.
