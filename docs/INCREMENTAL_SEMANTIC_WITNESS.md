# Modeled semantic verification receipts

A separate opt-in checked query binds a modeled verification receipt to the
current typed result fingerprint and semantic policy fingerprint. Missing or
incomplete ownership/allocation/cleanup/effects status rejects admission.
Ordinary calls are interface-only; a callee effect or signature change
invalidates callers, while a non-inlined callee body edit need not.

The result can be persisted through the v4 reference graph, but restored clean
results are invalidated by the independently supplied current facts.

This is a reference contract, not a checker: the external producer is assumed
to have verified the receipt facts. The status strings are fixtures, not proof
certificates or authorizations. No production backend should treat this model
as proof that a program satisfies ownership, zero allocation, GC or AOT.
Production receipts must bind full package-qualified semantic identities,
actual compiler verifier outputs and policy/ABI/allocator/runtime versions,
and track actual embedded inline/constant body dependencies separately.
