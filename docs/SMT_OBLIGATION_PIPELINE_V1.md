# SMT obligation pipeline v1 (proposed)

Status: proposal (roadmap item 26). Connects compiler-emitted proof
obligations to solver results (Z3 / cvc5), source locations and exact build
identities, so a proof claim is always auditable back to the exact bytes and
the exact source span that produced it.

Companion evidence:

- `atto-spec/formal/` — 89 `.smt2` obligation files plus TLA+ models and
  `.md` rationales (e.g. `arena-loan-identity-v1.{md,smt2}`,
  `callable-lifecycle-authority-v1.{md,smt2}`).
- atto-index.rs #48 — reconcile six-producer parity with interface projection
  and SMT proof.
- atto-index.rs #161 — bind unverified rank candidates to committed
  obligation incarnations.
- this repo #357 — verify worker ownership and failed-cleanup quarantine
  (formal).
- this repo `formal/` — shared proof-IR schemas consumed by every backend.
- atto-spec `verification/translation-validation-v1.md` (PR #836) — the
  source/target obligation pairs this pipeline carries.

## 1. The pipeline

```
compiler pass ──emit──▶ obligation (typed, located, identified)
                            │
                            ▼
                      solver runner (Z3 | cvc5 | replay-only)
                            │
                            ▼
                      result record (unsat | sat | unknown | error)
                            │
                            ▼
                      receipt (obligation ⇄ result ⇄ build identity)
```

Four stages, each with an admission rule:

1. **Emission.** A pass emits an obligation only with: a stable obligation
   id (content-addressed, not positional), the source span(s) it covers, the
   IR layer it belongs to (typed HIR / ownership MIR / verified MIR / backend
   IR — see IR invariants v1, item 25), and the build identity of the
   compiling artifact.
2. **Solving.** The runner picks a solver per solver-class declared in the
   obligation header (`z3`, `cvc5`, or either); a solver timeout or crash
   yields `unknown`, never a silent pass.
3. **Result.** Results are recorded per solver: model (`unsat` = proved),
   counterexample (`sat` = refuted, with a witness the compiler can
   re-check), or `unknown`.
4. **Receipt.** A receipt binds obligation id + result + solver name and
   version + exact build identity. Receipts are the only admissible evidence
   for proof claims; an obligation without a receipt is *open*.

## 2. Obligation identity rules

1. Ids are content hashes of the normalized obligation body plus its layer
   and span. Two producers emitting the same obligation produce the same id
   (six-producer parity, atto-index.rs #48).
2. Ids never encode positions: moving code does not mint new obligations, it
   re-attaches spans to the same id.
3. A rank candidate is unverified until bound to a committed obligation
   incarnation (atto-index.rs #161): candidate → incarnation binding is a
   pipeline edge, not a convention.
4. Re-emission of a known id with a different body is an error, not an
   overwrite: the id space is a commitment log.

## 3. Source location binding

1. Every obligation carries at least one source span (file, byte range) of
   the *original* Atto source, never only a post-lowering span.
2. Lowering passes that drop obligations must record the mapping
   (translation validation, item 29); an unmapped drop fails the pass.
3. Diagnostics for failed obligations render against the original span; a
   solver counterexample is re-projected to source before it is shown.

## 4. Build identity binding

1. Build identity = the exact commit plus the toolchain fingerprint of the
   compiler binary that emitted the obligation (zero-step CI runs are neither
   pass nor proof).
2. A receipt from a stale head is not evidence for the current head; the
   pipeline re-emits on identity change and the receipt log records the
   supersession chain.
3. Solver upgrades do not invalidate receipts (a proof is solver-independent)
   but re-solving under a new solver is recorded as corroboration, with its
   own receipt.

## 5. Solver runner obligations

1. Deterministic mode: with the deterministic single-thread mode contract
   (atto-common-source #391), obligation ordering and solver invocation are
   reproducible from the receipt log alone.
2. `cvc5` and `z3` are peers; the runner records which produced the receipt.
   A disagreement (`unsat` vs `sat`) blocks promotion until resolved — the
   same fail-closed rule as TJSV parity.
3. Replay: any receipt must be replayable from the recorded obligation text
   and solver version alone (no dependence on the emitting machine).

## 6. Admission summary

An obligation is **closed** iff: it has a stable id, source spans, a layer
binding, a result receipt bound to the exact build identity, and (for
promotion-relevant obligations) a passing translation-validation mapping.
Everything else is open, and open obligations are reported, never hidden.

## 7. Out of scope

- Proof search strategies / heuristics (runner policy).
- Interactive theorem proving (Lean lane — atto-spec item 30, PR #838).
- Model checking beyond the existing TLA+ suite.