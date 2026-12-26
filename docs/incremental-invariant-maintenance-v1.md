# Shared delta and invariant plan contract

Draft target, NOT_EXECUTED. Authored with OpenAI ChatGPT. Depends on [atto-spec #1093](https://github.com/atto-lang/atto-spec/pull/1093) and [atto-roadmap #5](https://github.com/atto-lang/atto-roadmap/pull/5). Coordinate with [derived actor state #1074](https://github.com/atto-lang/atto-spec/pull/1074) and [invariant-driven computing #3](https://github.com/atto-lang/atto-roadmap/pull/3); no competing normative semantics.

Define candidate typed plan nodes for signed ZSet deltas, exact conflict joins, index lookup/recheck, aggregate capacity, explicit clock input, staged mutation, validation and atomic publish. Carry stable state version, ownership region, effect and failure metadata through HIR and verified MIR. Indexes are derived, exact recomputation is fallback; no false-negative pruning. Rejected batches publish nothing. Rust oracle and portable AOT implementation are future work; no interpreter or tracing guest GC.
