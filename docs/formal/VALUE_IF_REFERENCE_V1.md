# Portable scalar conditional reference (v1)

These two SMT-LIB files are reference models, not a normative syntax proposal or a production compiler refinement proof.

Source: atto-lang/atto-source.java #2895, tested head d9296132a45aa2a97c31d9330dcee99b0095d2cf, tree f3fcee244e650990c0b341cedd52497ef07a581b.
Hosted receipt: https://github.com/gha-indie-worker/atto-ci/actions/runs/47370951759/job/145173393408 (six successful steps, eight UNSAT obligations, four SAT negative controls, Java guest cases=38).
Pinned blobs:
- formal/value-if-lazy-branch-reference.smt2 ec56d06e7735b608740b1f8fabaf6cbd8c0a2e
- formal/value-if-condition-fault-precedence.smt2 bb667b695d83b15df946a468c69a8b5332308ed7

Run `z3 -smt2 <model>` independently on each file; require exactly four unsat followed by two sat, with no unknown or timeout.

Scope: depth-two scalar conditionals, Boolean polarity, selected leaf, successful 64-bit value and first-fault identity; no general side effects, arbitrary-depth induction, parser acceptance, ownership or allocation guarantee. An unselected branch must not affect the selected result or fault.

Backend work: Java has scoped guest execution at the above tested head; Rust, LLVM, Forge, WASM, .NET, Cranelift and JS have not been qualified against these exact models and a shared guest corpus in this change. Require actual compiler/guest execution, positive and negative vectors, exact source SHA/tree and toolchain receipt, and separate native AOT evidence where claimed. Do not infer backend support from a solver pass.

The models are copied byte-for-byte from the Java PR; no private source is transferred. Shared-repository execution remains pending until independently replayed.
