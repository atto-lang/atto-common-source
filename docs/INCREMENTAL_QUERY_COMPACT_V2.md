# Compact incremental reference query fingerprints v2

Use a successful query's verified revision stamp only when the current input revision
is identical. Successful semantic input changes and deletions advance the revision;
identical inputs and absent deletions do not. No input changes during evaluation.
Active-query cycle detection precedes the stamp fast path. Failed computations never
publish a fresh stamp. This is a sequential reference model, not a concurrent cache.

Inline expansion and final link values hold ordered child identity/fingerprint pairs,
rather than recursively copying child values. Every direct dependency remains recorded.
This avoids exponential expansion of a shared inline DAG's *metadata*; actual inlining
can still expand code. Semantic and backend-specific query outputs are schema v2.
The model assumes collision-resistant fingerprints, deterministic queries, complete
dependency capture and a single immutable revision. It does not authorize reuse of
unverified typed IR or establish compiler guest parity.

Backend adoption: JS ESM, Java/Graal, LLVM native, Rust, Forge, Cranelift, .NET and Wasm
must preserve ABI/effect/ownership/target/allocator/runtime witnesses and fail closed
on unsupported features. Do not infer zero process GC or native AOT from this model.
