# Shared foreign resource descriptors and adapter generation

Draft / NOT_EXECUTED.

Versioned descriptor for ABI layout, ownership, allocator identity, callback effects/cardinality, exception mapping, thread affinity, async completion fence; generate C headers and C++ shims AOT. Reconcile Java #924 and ABI checker #4.

## Qualification
Preserve canonical Atto grammar, full AOT, zero guest GC, actor isolation, stackless continuations and deterministic reclamation. No new keywords ratified. Require positive and negative compiled guest fixtures, exact-head evidence, clean/incremental differential tests where applicable and fail-closed unsupported targets. Initial overlap search performed; full semantic disposition pending.
