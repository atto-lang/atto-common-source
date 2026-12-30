# Design verified layout IR and AOT specialization

Status: proposed, not implemented or qualified.

## Requirements

Represent logical schema separately from physical layout, with checked size arithmetic, field offsets, alignment, address space and block tails. Lower AoS/SoA/AoSoA through verified transformations; reject forged metadata and unsupported target layouts. Emit ahead-of-time variants and select at runtime without JIT. Preserve existing owner/generation checks.

## Integration gates

Reconcile existing specifications and open work before implementation, including atto-source.llvm#1870/#1875 and atto-source.java#1254. Preserve full AOT, zero-GC capability, actor isolation, stackless continuations and single/multithread parity. No private source export. Require exact-head executable conformance and independent review before merge. Current evidence: NOT_EXECUTED.

AI author: ChatGPT GPT-6.2 Sol.

## Implementation slice (host arithmetic model)

See `experiments/dop_vector_window_v1.rs`. This Rust model implements checked prefix-mask windows, splitting by initialized length, loop end and AoSoA tile boundary; coarser-granule same-field conflict detection uses block indices without rounding overflow. It deliberately does not duplicate existing physical geometry or mint pointer/owner authority. Unit tests cover exhaustive small windows, boundary/empty/overflow cases and enumeration against the conflict formula. Run with `rustc --edition=2021 --test experiments/dop_vector_window_v1.rs -o /tmp/dop-vector-tests && /tmp/dop-vector-tests`. Rust compiler unavailable in the authoring environment: **tests NOT_EXECUTED**. No production lowering or SIMD instruction evidence.

Canonical geometry remains [conformance physical layout v1](https://github.com/atto-lang/atto-platform-conformance/blob/main/docs/DOP_PHYSICAL_LAYOUT_V1.md), with existing LLVM [#1870](https://github.com/atto-lang/atto-source.llvm/pull/1870), owner [#1875](https://github.com/atto-lang/atto-source.llvm/pull/1875) and lease ABI [#1876](https://github.com/atto-lang/atto-source.llvm/pull/1876). Need checked source -> typed HIR/MIR -> physical addressing and genuine AOT scalar/vector differential runs, not a host model alone. Coordinate scientific shape/placement IR [#488](https://github.com/atto-lang/atto-common-source/pull/488), incremental operator IR [#492](https://github.com/atto-lang/atto-common-source/pull/492), and spec [#757](https://github.com/atto-lang/atto-spec/pull/757)/[#984](https://github.com/atto-lang/atto-spec/pull/984) before any promotion or merge. Legacy common-source GPU #245 is a complementary typed launch proposal, not superseded. Overlap audit is partial.
