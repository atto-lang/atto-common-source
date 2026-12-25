# Checked generic IR and semantic cache architecture

Draft / NOT_EXECUTED.

Extend #180 and spec #971: generic constraint environment, reusable checked HIR, witness descriptors, specialization budget, canonical cache key includes source semantics, target, compiler version, dependency fingerprints, ownership/effects; no stale reuse. Compare clean and cached artifacts.

## Qualification
Preserve canonical Atto grammar, full AOT, zero guest GC, actor isolation, stackless continuations and deterministic reclamation. No new keywords ratified. Require positive and negative compiled guest fixtures, exact-head evidence, clean/incremental differential tests where applicable and fail-closed unsupported targets. Initial overlap search performed; full semantic disposition pending.
