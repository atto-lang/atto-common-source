# Shared delta and invariant plan contract

Draft target, NOT_EXECUTED. Authored with OpenAI ChatGPT. Depends on [atto-spec #1093](https://github.com/atto-lang/atto-spec/pull/1093) and [atto-roadmap #5](https://github.com/atto-lang/atto-roadmap/pull/5). Coordinate with [derived actor state #1074](https://github.com/atto-lang/atto-spec/pull/1074) and [invariant-driven computing #3](https://github.com/atto-lang/atto-roadmap/pull/3); no competing normative semantics.

Define candidate typed plan nodes for signed ZSet deltas, exact conflict joins, index lookup/recheck, aggregate capacity, explicit clock input, staged mutation, validation and atomic publish. Carry stable state version, ownership region, effect and failure metadata through HIR and verified MIR. Indexes are derived, exact recomputation is fallback; no false-negative pruning. Rejected batches publish nothing. Rust oracle and portable AOT implementation are future work; no interpreter or tracing guest GC.

## Host reference

Run `rustc --edition 2021 --test tools/iim/iim.rs -o /tmp/iim-test && /tmp/iim-test`. The mutex serializes decisions. Each batch consolidates signed changes, removes due holds from active indexes, retracts old rows and validates additions against the staged index. Disjointness makes the predecessor search exact. The snapshot clone costs linear time and space. Expired rows remain in history. The trusted clock must be monotonic, nonblocking and non-reentrant. The administrative delta API assumes authorized inputs. Customer confirmations use the versioned confirm path.

See [independent day enumeration](https://github.com/atto-lang/atto-platform-conformance/pull/2407). Host coverage excludes guest lowering, persistent recovery, cancellation and distributed authority.
