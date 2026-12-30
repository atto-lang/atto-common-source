# Checked signed-i64 guard contract

Status: MODEL_PROVED, not source-proved or backend-refined.

Run with Z3 4.13.3: `z3 -smt2 formal/checked-i64-guards/model.smt2`. Require P01-P10 UNSAT, M01-M05 SAT, R01-R03 SAT in order; reject unknown, errors, timeout, missing or extra output. The locally executed model Git blob is `a99cfa0e1c5599d52e899f15fc8d9a01d8bd38d6` (10 UNSAT, 8 SAT). Each query is independent. The sign tests are compared with widened exact signed addition/subtraction; the division/remainder guard is transcribed from atto-source.llvm#911 at head `7293b7fd613571a3506a849500d7c7fa6abe73b8` (not generated from compiler IR).

P07 and P09 cover both reachable and rejected paths, including the constant-folded invalid divisor cases. P08 and P10 ensure substitution is identity on admitted operands (for remainder, excluding -1). The model does not prove quotient truncation, signed modulo policy, multiplication, remainder result equivalence for -1, error identity/ABI, source typing, evaluation order, LLVM poison propagation or compiler correctness. It assumes the declared BV64 semantics and specified invalid operand pairs. SAT mutant obligations establish existence of a disagreement, not runtime execution.

## Backend acceptance

Java, LLVM, Forge, .NET, Wasm, Cranelift, Rust and JS should separately derive each guard from actual typed IR and compare it with this independent contract. HDL is applicable only to the corresponding implemented integer profile. For each backend record exact source and compiler revision, solver version, obligation ID, generated IR and solver transcript, negative mutations and actual compiled guest results (including min/-1, zero, signed extremes). Do not promote model results to backend pass. Unknown, unsupported, timed-out and unexecuted checks remain unverified. No cross-org source transfer is required for this standalone model.

## Replay gate

Run `node --test formal/checked-i64-guards/replay.test.mjs` and `node formal/checked-i64-guards/replay.mjs /absolute/path/to/trusted/z3`. The runner pins SHA-256 `460ffe9878ea2fc84e207592fae72f6c0f6b1d455dd5a65e6370daeda25c53cd`, then sends the same verified bytes to the solver on stdin. Deliberate model edits must be reviewed before updating the pin. A 12-case regression suite includes four model-byte rejection cases and six invalid-transcript rejection cases. This is a consistency gate, not a proof certificate checker or solver attestation. The solver executable and host environment remain trusted; a version string does not authenticate them. Locally the exact model and replay code ran against libz3 4.13.3.0 through a CLI-compatible adapter; official CLI and hosted execution remain unverified.


## Gradual interval reference (proposed)

Companion to [AttoSpec gradual verification #425](https://github.com/atto-lang/atto-spec/pull/425). The standalone Rust reference adds conservative rectangular interval rules for add/subtract/multiply/negate/divide and signed array indices. It complements the existing SMT guard model, rather than replacing it or the experimental typed HIR/MIR work ([#80](https://github.com/atto-lang/atto-common-source/pull/80)). Each operation is analyzed independently; intermediate overflow must never be hidden by a later in-range result. Multiplication uses all four endpoints in exact i128 arithmetic. Division excludes both zero and signed-min/-1. An index is safe only when nonnegative and strictly below the smallest possible length.

```sh
rustc --edition=2021 -D warnings --test formal/checked-i64-guards/gradual_interval.rs -o /tmp/atto-gradual-tests
/tmp/atto-gradual-tests
```

The seven Rust tests cover malformed intervals, endpoint hazards, policy outcomes, and boundary-interval comparisons against checked Rust operations. A rectangular overapproximation that includes a hazardous input is **unknown**, not a validated source counterexample. A safe result is conditional on nonempty input intervals and all modeled operands satisfying them. Index length must describe the same collection at the access, not a stale alias or previous SSA version.

Policy decisions are reference-only: checked/report retain checks when unresolved; require reports a missing proof; certify always requires separate evidence. ModelSafe only produces a candidate for source validation, including in require mode. No result authorizes code generation. Compiler fact provenance, dominance, memory stability, intermediate effects, scope selection and transitive requirements are not implemented here. Next integration: typed SSA adapters and pinned SMT replay for unresolved cases, followed by actual source-compiled positive/negative guests. No new proof IR, solver engine, runtime dependency, or source grammar. Rust compilation and tests are NOT_EXECUTED locally at initial submission (rustc unavailable); hosted evidence requires actual steps.


### Path-local scalar SSA pilot

The first reference revision's exact-head debug and optimized Rust CI executed successfully ([run 46470562289](https://github.com/atto-lang/atto-common-source/actions/runs/46470562289), head f259fd926236e1c30f3289e7a5309407f30ac847). The next revision adds immutable numeric ValueId facts, checked literal comparison refinement on separate true/false paths, duplicate/missing definition rejection, bounded storage, and explicit contradiction detection. Five additional tests include signed extrema, branch inversion, reassignment identity, conservative interior != handling and concrete edge enumeration. Contradiction is not an authorization to remove a path. The pilot deliberately does not accept arbitrary imported intervals, mutable memory, merge/phi, loop or call summaries. This is an in-memory reference, not an adapter for the actual `--index-cfg-v1` producer. Integration must use the existing AttoIndex SSA verifier (#59/#64) and authenticate source/IR/dependency identity before any check can be removed. New revision CI must execute independently.

### Additional interval obligations

The reference now models narrowing to a signed-i64-representable destination range, half-open slice bounds with independent rectangular intervals, nonnegative byte extents bounded by signed-i64 MAX, and the nonzero divisor rule for Atto signed remainder (including MIN % -1 = 0). These rules do not establish source facts, pointer lifetime, layout, target address width or production check-elision authority. A compiler must use governing target type/layout and exact SSA/alias facts. The extra source-free SMT model is [gradual-extra.smt2](gradual-extra.smt2), Git blob b1f0ab62109f196394a1fc96824d999c04a9e51b. Local libz3 4.13.3.0 evaluated those exact model bytes via a minimal C API adapter: P07/P08/P09 UNSAT, M04/M05/M06 SAT. Mathematical implications and negative controls only; not a certificate, official CLI replay, Rust compilation or guest execution. The Rust suite adds a focused test and three further boundary-oracle comparisons. Rust compiler unavailable locally; Rust and guest execution remain NOT_EXECUTED. Canonical policy consolidation: [atto-spec #425](https://github.com/atto-lang/atto-spec/pull/425).

### Normal continuation and inherited joins

The exact previous head `45a7604c14897e5d527951e037de8ec878970f5e` passed 13/13 debug and 13/13 optimized reference tests on [run 46474093483](https://github.com/atto-lang/atto-common-source/actions/runs/46474093483). Other checks failed: missing historical numeric.ores path (16 errors in each of two suites) and unclassified stdlib/net/http3_frames.atto. These are actual executed failures, not runner admission failures; no cross-org mirror resolves them automatically. They must be reconciled rather than bypassed.

The next reference revision adds checked normal-continuation transfer with fresh result IDs and a conservative convex-hull join of inherited SSA values. It never treats an unknown operation as safe; the result of a successful but unproved checked operation has full i64 range. Exceptional edges receive no result definition. A join forgets branch-specific facts and branch-local IDs; it rejects missing inherited values and non-refining incoming intervals. Four new tests cover one-sided proof loss, missing and malformed edges, fresh normal-result identity, exceptional-edge separation, and sampled concrete arithmetic agreement. This is deliberately not a general phi implementation or source-provenance authenticator. A real adapter must independently establish the complete incoming-edge set, dominance, lineage, semantic identity, and actual checked normal/exceptional control-flow split; do not use arbitrary caller-supplied PathFacts as trusted compiler evidence. No production check elimination, compiler guest execution or new cross-backend parity is claimed. New head test status awaits exact-head execution.

### Scoped policy and relational ordering

The previous scoped-policy head `0136147a1b1b860eaae552cc622a8b65240f835f` passed 21/21 debug and 21/21 optimized reference tests on [run 46492813778](https://github.com/atto-lang/atto-common-source/actions/runs/46492813778), job 142109646178. The three broader checks remain failed pending library repair #192; do not bypass them.

The next revision adds a bounded relational ordering graph for immutable scalar SSA IDs (256 explicit edges). A path containing a strict comparison establishes a strict endpoint ordering; cycles with a strict edge reject as contradictory, not as proof coverage. True/false edge polarity is explicit. Nonnegative index plus strict ordering against the *same* length value produces a ModelSafe index candidate even when interval analysis alone cannot. Joins conservatively drop relational facts; new SSA identities cannot inherit old edges. No memory, phi, loop or opaque-call analysis; the actual collection-length identity, scope, dominance, complete incoming edges and reachability must be independently established by a source adapter. Five new tests include a concrete-edge oracle, stale identity, branch join, contradictory cycle and budget cases. This is not check-elision authority.

[relational-order.smt2](relational-order.smt2) was executed locally via a minimal libz3 4.13.3.0 C API adapter, with exact committed blob `72468c2d6bf646dc7abd92819e2d4872c00c3570` (SHA-256 `1ad33ebebd78877e896d1a30a4a65a07678b90e89980b96677f245d3d5fedb23`): P01–P04 UNSAT; M01–M03 SAT. These are source-free mathematical queries, not a proof of the Rust implementation, authenticated compiler facts or guest execution. Latest 26-test Rust revision requires exact-head CI. No Python added.

### Strict gradual SMT replay gate

All three gradual models now have fixed SHA-256 pins and independently enumerated ordered result labels in the existing replay runner:

```sh
node --test formal/checked-i64-guards/gradual-replay.test.mjs
node formal/checked-i64-guards/replay.mjs --gradual /absolute/path/to/trusted/z3
```

Local Node 22.16.0 executed all 10/10 new validator test groups. The replay script (Git blob 1ecb3871c111bab9c29fc98ffbffeb401a35b7c1), test script (25e37610b58c616ce7deda6a7f0e47d5ab610d5b) and all three SMT files were independently matched to committed Git blobs before execution. The actual installed libz3 4.13.3.0 ran via a local CLI-compatible C API adapter; the complete strict replay passed: interval 6 UNSAT + 3 SAT, extra 3 UNSAT + 3 SAT, relational 4 UNSAT + 3 SAT, total 22 queries. The official Z3 CLI was not installed and this is not solver-binary authentication or compiler/guest qualification. New hosted workflow triggers on all guard-model changes and executes the transcript and model-byte validation tests, explicitly not solver execution.

The pre-replay exact head 605d0f33d6795e3a9daeb36c4f3d035fd22b672d passed 26/26 debug and optimized Rust reference tests (run 46537869578), common contracts (46537869559) and library boundary (46537869408) after the #192 library repair. The new head requires fresh hosted execution.

### Unit-step forward loop induction

The new `loop-induction.smt2` (SHA-256 `fdbc77ad7c11e5c86d398a01b55fe2131818f9631235605203ae68b665f6c33d`) establishes initialization, guarded access, checked increment, backedge preservation, exit equality and a decreasing nonnegative ranking function for an immutable nonnegative signed-i64 length and unit-step induction variable. Six proof queries returned UNSAT, four weakened-premise controls and two reachability controls returned SAT using local libz3 4.13.3.0 via its C API. The strict replay gate pins bytes and ordered labels, now 19 UNSAT, 13 mutant SAT, 2 reachability SAT. The model requires the compiler to establish actual induction variable/length SSA identity, dominance, every backedge, no intervening mutation/alias invalidation, and exact checked arithmetic. Termination is conditional on each body iteration returning to the backedge, not a proof of arbitrary body termination. No heap validity, source proof, check elision or backend certification. New hosted validator execution pending.

### Modular checked call contracts

`modular-call.smt2` (Git blob `7b817b2e2aa3932da5af2753176030ac229dcf88`, SHA-256 `c0ccf51bd93cbf2a23e12ba5262d141fc287baca4c3694889430c67e402ac257`) proves the modeled caller guard, callee increment, postcondition, downstream checked decrement and composition identity. Exact bytes executed locally via libz3 4.13.3.0 C API: 5 UNSAT, 4 mutant SAT, 2 reachability SAT. The replay inventory now contains 24 UNSAT, 17 mutant SAT and 4 reachability SAT across five models. Call contracts require independent proof against the actual callee body, exact dependency and argument/result SSA identities, and normal return; not a proof of arbitrary call termination or effect safety. A range-only return summary is insufficient for relational identity. No trusted compiler admission or check elimination. Hosted validator tests pending.

### Ordered subtraction

The scalar model first checks operand intervals. If they are insufficient for subtraction, it consults branch-local ordering of the exact operand SSA IDs. For example, `0 <= b <= a` implies `0 <= a - b <= INT64_MAX`. A nonpositive difference can reach `INT64_MIN`; a nonnegative difference of two nonpositive values must exclude `0 - INT64_MIN`. The model carries the proven range on normal continuation. The audited compiler still emits checked arithmetic.

The pinned [relational-order model](relational-order.smt2) includes three subtraction implications and two weakened-premise controls. The replay inventory now contains 27 proof queries, 19 mutant controls and four reachability controls. [Pia's verifier](https://github.com/deanberris/pia-lang/blob/main/docs/verification.md) uses compiler-generated goals with an interval fast path and SMT for the remainder. Atto's model supports gradual adoption by reporting a candidate while keeping the checked execution path.
