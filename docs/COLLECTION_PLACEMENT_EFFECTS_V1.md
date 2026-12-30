# Collection placement and allocation-effect contract v1 (candidate)

Companion to [atto-spec #474](https://github.com/atto-lang/atto-spec/pull/474); not a new public grammar, emitted ABI or implemented feature claim. Shared compiler semantics belong here; physical allocator and codegen remain backend-owned. Preserve existing persistent Vector and List/Array compatibility.

## Typed placement record

Retain nominal collection kind, logical extent, inline extent, element layout/alignment, ownership and lifetime evidence through HIR/MIR and ABI selection. The lowering record must distinguish:
- fixed inline aggregate with no separate backing allocation;
- borrowed view with no owned backing allocation;
- persistent immutable storage, including static materialization;
- dynamic owned backing, requiring independently admitted allocation effect;
- explicit hybrid overflow (only when a declared spill policy and allocation effect permit it).

A stack-frame candidate requires known bounded layout, remaining whole-activation budget after other live values/alignment/spills, nonescaping lifetime, and identity/loan semantics compatible with the selected representation. An existing destination (including a caller-owned return slot, actor field or continuation slot) needs independently proven layout, writable authority, sufficient extent and lifetime. Inline placement in that destination is not a separate buffer allocation; acquisition of the containing storage is accounted separately. No silent boxing or heap fallback for strict inline values. Dynamic nonempty backing requires allocator authorization, owner/region evidence, checked extent and quota. An empty dynamic descriptor may use a non-dereferenceable sentinel. Noalloc does not imply pure, and an allocation budget is not permission to allocate.

For relocation, use peak old + new + metadata/scratch charge, forbid incompatible live loans, prepare before irreversible transfer, then publish and reclaim exactly once. No cancellation/throw boundary after an irreversible non-Copy move begins unless reversible transfer is independently proved. Generation retirement and domain/epoch evidence are separate from checked byte spans. This pilot does not specify physical descriptor fields or universal pointer encoding.

## Reference scope and backend handoff

The finite model tests scalar inline and dynamic placement using abstract authenticated destinations and allocation effects. It does not infer real lifetimes, acquire memory, prove ownership, model hybrid/persistent data or compile Atto source. Unknown evidence rejects. Zero-size inline aggregates are permitted by this shared candidate, whereas the narrow Rust arithmetic pilot excludes zero length; classify that as a profile limit until implemented. For the direct byte-offset end-exclusive boundary, Rust #1071 admits 2^32; the current native LLVM ActorSlabHeap32 binding admits at most UINT32_MAX. Never silently generalize the Rust mathematical limit to LLVM's physical allocator. Scaled offset and slot/generation encodings are separately versioned.

| Backend | Required refinement |
|---|---|
| Java | preserve nominal kind instead of ListType erasure; unmanaged destination and allocation telemetry |
| Rust | refine #1071 planner with distinct explicit allocation authorization and typed destination proof; preserve #1049 actual bounded scalar guests |
| LLVM | refine #1356 native host differential into source-compiled guest evidence; preserve existing bind limit |
| Forge | checked native placement and backing allocation; differential sanitizer evidence |
| Wasm | pinned linear-memory profile and widened extent check |
| .NET | unmanaged payloads, no implicit boxing, NativeAOT evidence |
| Cranelift | typed frame/destination slots and checked allocation effects |
| JS | explicit linear-memory profile, distinguish host object allocation |
| Realtime | bounded whole-activation memory and effects |
| HDL | fixed extents and explicitly supported static storage |
| Self-hosted | portable semantics and separate bootstrap receipts |

Initial overlap triage: [Rust #1071](https://github.com/atto-lang/atto-source.rs/pull/1071), [Rust #1049](https://github.com/atto-lang/atto-source.rs/pull/1049), [LLVM #1356](https://github.com/atto-lang/atto-source.llvm/pull/1356), [Java #2516](https://github.com/atto-lang/atto-source.java/pull/2516), legacy common-source #283 and #257 (collection methods and constructor grammar, not allocation effects). No new competing compiler implementation or full merge audit. Exact-head compiled positives, negative no-artifact, representation/effect/allocator instrumentation and actual CI are required before any backend cell passes.

Run `node tests/collection-placement-effects-v1.mjs` for the host-only reference check. No backend claims.
