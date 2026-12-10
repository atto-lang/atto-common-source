# Forwarding call elimination v1 (proposed)

Goal: rewrite a statically resolved direct call to a transparent forwarding function into a call to its terminal implementation, without cloning the body. This is not general inlining, tail-call optimization, or symbol deletion.

## Admission

After type, linkage, effect and ownership checking, derive a descriptor from the actual checked IR. Require exactly a single direct call with positional identity SSA arguments and identity return, no other executed operations, matching canonical full callable contract (including calling convention, parameter/result types, generic instantiation, ownership/borrow and effect contracts), and a proof that deleting the intermediate frame cannot affect observable behavior. Require direct linkage and caller authorization for the new edge. No guest-supplied flags, text matching, or hash-only equivalence. Validate every intermediate link. Reject missing data, indirect/virtual dispatch, recursive forwarding cycles, unknown call targets and exhausted budgets. V1 intentionally excludes argument permutation, constants, identity-return-only functions, dynamic dispatch, nontrivial generics and arbitrary cross-module rewrites. Treat those as separate extensions.

Never skip actor mailbox or supervisor authority, interceptors, access checks, cancellation/safepoints, task/suspension transitions, cleanup/defer/drop, catch/panic behavior, observable profiling/debug/stack traces, resource accounting, runtime instrumentation or ownership transfer. If any such effect is observable or unknown, do not rewrite. Recheck call-site visibility and ownership/effect admission after rewriting; preserve already-evaluated SSA operands exactly once and in their original order. Preserve public, address-taken, reflected and externally referenced wrappers; symbol deletion is a distinct reachability pass. Retain source maps or disable optimization when frame fidelity is required.

## Reference and evidence

Run `node --test tests/forwarding-call-elimination-v1.test.mjs`. The isolated host model enumerates all 625 four-node functional graphs, compares all 2,500 starting states with an independent bounded interpreter, and exercises malformed, missing, incompatible and cyclic cases, budget controls and nonmutation. This is bounded endpoint equivalence under supplied descriptors, NOT proof of compiler descriptor derivation, full source semantics, unbounded graph refinement, or emitted backend code. The reference is not a production MIR pass. Default budget 64 links; exceeding the budget leaves the call unchanged. No partial rewrite on rejection.

## Integration gates

1. Build descriptors exclusively from checked common IR and validate rewritten caller edges using production checkers. Establish a refinement argument for identity forwarding and prove argument, error, borrow and cleanup trace equivalence, with negative controls.
2. Add executable source-level optimized/unoptimized fixtures for simple and chained wrappers, scalar and borrowed arguments, traps, cleanup, actor isolation, linkage and symbol identity. Inspect emitted direct call operands, not just tail jumps; ensure private dead wrappers can be dropped by a separate reachability pass.
3. Qualify Java, Rust, LLVM, .NET, Cranelift, Wasm, JS, Forge and Wasmtime individually. Exact-head material CI receipts required; no backend parity claimed here. Existing LLVM #1370/#1373/#1377 and Rust #1123 remain independent lower-level forwarding/inlining work; Java #2764 is bounded body expansion, not this rewrite.
4. Compare machine code/bytecode, executable size, stack and compilation cost. Enable by default only in verified profiles; retain debug/observable frame policy.

## Call-site admission reference

`planForwardingCall` accepts a trusted checked-IR call record and a pure compiler admission checker. It requires a direct call and explicit frame-elision policy, preserves the original ordered SSA operand identities (including repeated operands), retains call-site metadata, and requires affirmative admission for both the original and replacement edge. Non-boolean results, missing evidence and checker exceptions reject the proposal. The returned immutable proposal does not modify the input or delete symbols. The caller must still establish descriptor provenance and implement the actual checked MIR rewrite transaction.

Run `node --test tests/forwarding-call-elimination-v1.test.mjs tests/forwarding-call-site-v1.test.mjs`. The call-site test enumerates all 625 four-node graphs, four start nodes and sixteen caller visibility/admission masks (40,000 cases), comparing against an independent endpoint/admission oracle. This is a bounded model, not a production proof of ownership, effect or SSA provenance.
