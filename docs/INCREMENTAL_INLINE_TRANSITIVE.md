# Transitive inline dependency admission (reference prototype)

A body-only edit must propagate through all *actually embedded* inline bodies,
even when the immediate callee's own typed MIR is unchanged. Ordinary non-inlined
calls still depend on ABI/effects rather than callee body. Each inline expansion
query records the checked MIR plus the nested inline expansion queries and the
current direct inline-edge list. A changed edge, including removal, recomputes the
owning expansion and propagates to its consumers. Cycles fail closed in this
prototype; production backends must represent finite expansion instances or
conservatively invalidate an SCC, not silently reuse an incomplete witness.

This rule is backend-neutral: JS, Java/Graal, LLVM, Forge, Rust, Cranelift, .NET,
and Wasm may choose different inline policies; each must declare all bodies
actually embedded in the artifact. The reference model is not backend adoption.
AOT artifacts must separately key target, runtime ABI, ownership/drop/effect and
allocation witnesses. No inference about process GC or native AOT follows.

Formal fixture: `verification/formal/incremental-inline-transitive.smt2`.
Expected: UNSAT UNSAT UNSAT SAT SAT UNSAT. The fourth check is a counterexample
to the old immediate-MIR-only rule; the fifth is a non-inlined path reuse witness.
