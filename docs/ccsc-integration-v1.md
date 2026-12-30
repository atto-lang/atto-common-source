# CCSC integration with callable contract IR

Candidate, not executed. AI-assisted. Extends existing PR #482 rather than creating a competing IR. Authority pending atto-spec #1120 and generic coherence #1056; conformance #2421.

## Preserve semantic coloring
The existing phrase "verified contracts are erased at lowering" applies only to redundant runtime checks, never to semantic contract identity, exported signatures, proof obligations, indirect-call admission or compiler verification metadata. No interpreter, tracing GC or mandatory runtime contract object is required. Preserve existing invocation interval, capture, lease and retirement semantics; minimum successful-completion obligations and maximum starts are distinct.

## Shared representation extension
Every fnc, mtd and routine and callable value has a versioned contract with independent dimensions: kind, type signature, receiver/capture ownership, phase effects (construction, execution, poll/await, cancel, drop), required capabilities, domain/provenance, failure classes, invocation interval, retirement, determinism, durability and timing. Each dimension is known, explicitly parameterized or unresolved. Unresolved is never empty; reject unresolved external contracts. Separate may-effects from must-guarantees. Reuse existing interval and capture IR rather than duplicating it.

Generic associated type/effect normalization uses the generic solver, checks definitions before instantiation and preserves region bounds. Dynamic dispatch must satisfy a sound contract envelope. Effect inclusion alone cannot establish ownership compatibility or timing guarantees. Trusted actors outside TenantVM remain supported.

## Integration and tests
Extend the existing checker incrementally: validate completeness; phase-specific effect subset; conservative recursive propagation; capability and domain checks; contract compatibility at module and FFI boundaries; preservation checks for lowering. Add negative tests for unknown-to-empty coercion, hidden suspension, hidden worker blocking, indirect effect widening, and erased ABI metadata. Keep existing eight tests and invocation semantics. Use conformance #2421 target vectors; executable guest evidence remains independently required. No backend qualification claimed.

## Review blockers
PR #482 was reported nonmergeable before this addition. Inspect current base and reconcile actual conflicting files; no force update or merge without exact-head CI and governance. Existing JS host reference is not a guest implementation; new production tooling should follow repository language policy. 
