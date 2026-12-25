# P0: Branch-aware incremental IR and state ABI

Specify branch/version/epoch identities in incremental cache keys, immutable sharing and copy-on-write mutable operator state, branch-local dependencies, typed snapshot schema and compatibility checks, merge invalidation and recomputation, transactional publication, cleanup and budget accounting. Full AOT lowering, no implicit global cache, no tracing GC. Explicit capability restoration and distributed fencing; solver warm starts only when compatible. Define stdlib and DB adapter interfaces without requiring a particular database engine.

Companion to DBSP incremental functions v1 and atto-spec #1063 / atto-platform-conformance #2385. Preserve full AOT, zero tracing GC, actor isolation, single/multithread parity and bounded deterministic reclamation. Design only; implementation and qualification outstanding.

AI attribution: OpenAI GPT-6.2 Sol Instant.
