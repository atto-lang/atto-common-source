# Ownership MIR receipt contract v0 (proposal)
AI-assisted by OpenAI ChatGPT. Non-normative, NOT_EXECUTED. Companion to atto-spec #1121 and atto-formal-verification #157, #159, #160. Extend existing shared schemas after inventory; do not introduce a competing production MIR.

## Required semantic inputs
- Versioned typed functions, explicit execution/effect coloring, CFG blocks and edges, typed places and projections, allocation identities and generations.
- Explicit initialize, move, shared copy, independent deep copy, borrow/reborrow/release, retire, enqueue/deliver/recover and capability operations.
- Actor heap identity and optional TenantVM incarnation; trusted actors need not belong to a TenantVM.
- Exceptional, cancellation and suspension edges; checked arithmetic and explicit resource bounds.
- Canonical ordering, stable discriminants, explicit widths, no host pointers or implicit default effects.

## Verification boundary
The consumer reconstructs obligations from canonical MIR, not an emitter-provided assertion alone. Bind source, MIR, obligation, encoding, target, semantics, assumptions and artifact digests to each receipt. Envelope parsing and context matching are not proof acceptance. Independently validate encoding and certificate. Source-to-MIR and backend lowering remain separate obligations. No interpreter or tracing GC is introduced.

## Initial vertical slice
1. Inventory existing shared schemas and Rust CFG exporter; map existing types rather than invent parallel ones.
2. Export two mutable half-open regions with allocation identity, generation, checked bounds and complete reachable path evidence.
3. Independently reconstruct the counterexample obligation; validate RUP certificate and reject unrelated CNF.
4. Bind exact AOT artifact and replay offline; negative controls mutate each bound field.
5. Add executable conformance fixtures and second backend only after exact-head evidence.

No schema migration or implementation is claimed. Human review and semantic overlap audit required before promotion.

## Actual existing compiler integration point

The Rust compiler already has [structured-cfg-v1 L3 borrow export](https://github.com/atto-lang/atto-source.rs/blob/main/docs/BORROW_L3_EXPORT.md), emitted by src/borrow_export.rs from its existing in-pass checker and independently cross-checked by atto-borrow-checker.rs. Its JSONL identifies exact source bytes, function, CFG and ownership events; it explicitly states expectedInstructionIds is the event stream itself, not an independent typed-IR census; unsupported forms are mirUnavailable. This is not a complete region/provenance or package lock snapshot and cannot by itself support ADJ0 extraction. Do not manufacture range coordinates or convert L3 AGREE to VERIFIED. Integrate alongside existing source.rs #987 package and borrow-export stack; preserve #180 package-qualified declaration identities. Required addition to existing typed MIR (not a parallel production IR): stable allocation/generation and place identity, exact integer width and overflow semantics, byte offset/length checked against allocation, live/suspension/cancellation paths, read/exclusive access, origin source map, full independent obligation inventory. Emit no receipt for unsupported or missing evidence. Package APM0/APB0 pilot in formal-verification #160 identity-binds bytes and range records, but relies on independent trusted extraction. For cross-compiler translation validation, choose a reference checker not a correctness oracle: compare canonical semantic inputs and property/assumption IDs, reconstruct each target-specific obligation, check target-specific lowering/refinement certificates, and execute paired AOT positive/negative fixtures. No identical binary digest expectation across targets. No source/MIR/target proof until actual extraction and checked correspondence exist.
