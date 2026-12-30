# Shared typed optimization IR and solver ABI

DRAFT / NOT_EXECUTED. Companion: https://github.com/atto-lang/atto-spec/pull/1048.

Extend heterogeneous IR #67: immutable problem hash, typed decision domains, objective and constraint DAG, units, exact/tolerance policy, capability-bound solver adapter, typed outcomes and certificate bytes, ownership and cancellation ABI. No solver algorithm in compiler.

Preserve canonical Atto grammar, full AOT, zero guest GC, stackless continuations, actor isolation and deterministic cleanup. Require exact-head executable evidence and independent oracles; unsupported targets fail closed. Reconcile existing and legacy work before readiness. No implementation or proof claimed.
