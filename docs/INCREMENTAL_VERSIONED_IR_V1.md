# Draft shared incremental IR contract

AI-authored (OpenAI ChatGPT). Tracks #493 and atto-lang/atto-spec#1063. Portable implementation belongs in stdlib/; this document proposes backend-neutral interfaces, not a second runtime.

## Records
VersionId: opaque immutable snapshot identity, scoped by dataset and lineage.
NodeKey: semantic function identity, generic instantiation, deterministic environment and input identities.
Dependency: exact key, absent key, range or upstream node version.
Delta: consolidated signed multiplicities over typed values.
CacheEntry: node key, output, dependencies, publication epoch and ownership handles.

## Operations
Begin(snapshot, epoch) creates an isolated transaction; Observe records dependencies; ApplyDelta computes candidate output; Validate checks observed versions and writer epoch; Publish atomically commits output and dependencies; Abort releases transaction-owned allocations. Fork creates a distinct lineage with immutable shared roots. Retire releases owned roots when no live snapshots or tasks retain them.

AOT lowering emits typed operators and explicit destruction paths. No runtime interpretation. Preserve ownership and effect metadata through optimization. Unsupported operators have explicit full-recompute lowering or diagnostics. Numeric semantics cannot change silently. Device transfers and suspension preserve outstanding borrows.

## Integration gates
Audit existing HIR/MIR and stdlib APIs before choosing concrete types. Backends own lowering and native adapters. Require exact-head guest tests for delta equivalence, branch isolation, cancellation and crash consistency. Coordinate atto-lang/atto-platform-conformance#2385. This draft does not claim any implementation exists.
