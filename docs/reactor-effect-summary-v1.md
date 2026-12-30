# Portable reactor effect summaries (proposal)

Consumers are the current HIR/MIR effect passes, not a new frontend syntax. Normative semantics remain in [atto-spec](https://github.com/atto-lang/atto-spec). Proposed analysis dimensions: may_suspend, may_park_carrier, may_allocate, may_invoke_unknown_host, and bounded_work (proved/unknown). Use existing exception effects rather than reclassifying them.

Join may-effects by union; bounded_work survives only if every reachable callee and loop is proven bounded. Resolve recursive SCCs conservatively to a fixpoint. Unknown dynamic targets, FFI and callbacks are not pure; known finite target sets join every member. Never infer non-parking from an API suffix. A worker bridge may remove may_park_carrier at the guest call boundary only if the bridge is bounded and the guest continuation actually suspends.

Candidate cases:
| Case | Expected |
|---|---|
| direct and indirect non-parking I/O | may_suspend, not may_park_carrier |
| unknown callable inside reactor | reject or explicit existing worker boundary |
| recursive unbounded loop | bounded_work unknown |
| critical-write calling suspending callback | existing critical rule rejects |
| finite AOT dispatch with one parking target | may_park_carrier |

Record symbol identity, summary provenance and diagnostic source span. Do not persist a trusted summary across changed callee/body hash. Compile negative guest tests before executable IR, and run positive cases on each backend. No parser/guest claims. Integrate with [Java #1095](https://github.com/atto-lang/atto-source.java/pull/1095), [LLVM #568](https://github.com/atto-lang/atto-source.llvm/pull/568) and [legacy critical-effect #207](https://github.com/ores-truffle-oreslang/oreslang-common-source/pull/207), not competing effect metadata.
