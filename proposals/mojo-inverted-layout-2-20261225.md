# Design verified layout IR and AOT specialization

Status: proposed, not implemented or qualified.

## Requirements

Represent logical schema separately from physical layout, with checked size arithmetic, field offsets, alignment, address space and block tails. Lower AoS/SoA/AoSoA through verified transformations; reject forged metadata and unsupported target layouts. Emit ahead-of-time variants and select at runtime without JIT. Preserve existing owner/generation checks.

## Integration gates

Reconcile existing specifications and open work before implementation, including atto-source.llvm#1870/#1875 and atto-source.java#1254. Preserve full AOT, zero-GC capability, actor isolation, stackless continuations and single/multithread parity. No private source export. Require exact-head executable conformance and independent review before merge. Current evidence: NOT_EXECUTED.

AI author: ChatGPT GPT-6.2 Sol.
