# Define AOT incremental IR and operator lowering contracts

Add design for typed HIR modifier, transitive effect eligibility, ownership MIR and verified incremental operator graph. Lower map/filter/group/sum/join/arrangement/integrate/differentiate and explicit fixpoint; maintain old-state vs delta ordering, checked weights and arithmetic, typed state layouts, cleanup on cancellation, versioned cache keys and atomic publication. Explicit computation handles own state; ordinary calls remain full evaluation. Compile both full and incremental paths AOT; unsupported operations fail closed unless explicit fallback allowed. Define backend capability matrix, ABI versioning, checkpoint schema, diagnostics, state budgets and instrumentation counters. No interpreter or runtime code generation required. Coordinate portable stdlib API and avoid duplicate dependency graph implementation.

## Shared constraints
AI attribution: OpenAI GPT-6.2 Sol (Instant).
Coordinate with https://github.com/atto-lang/atto-spec/issues/1063 and https://github.com/atto-lang/atto-platform-conformance/issues/2385. DBSP-inspired algebraic updates complement dependency-based selective recomputation. Full AOT, zero tracing GC, actor isolation, bounded retained state, deterministic ownership-based reclamation, single-thread guest and multithread parity. No implicit global cache. This is a design-only proposal, not implemented or qualified.
Canonical syntax:
```atto
incremental fnc revenue(orders: ZSet<Order>) -> decimal {
    return orders.sum(|o| -> o.price);
}
```
