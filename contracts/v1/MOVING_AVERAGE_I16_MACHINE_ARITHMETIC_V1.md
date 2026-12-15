# Moving-average i16 machine arithmetic v1 — candidate reference

This is a backend-neutral arithmetic reference for the three-sample moving-average fixture in atto-source.rs #989. It is not a normative language change or a compiler/runtime certification. A full window is three signed 16-bit samples. A replacement subtracts the actual oldest sample and adds the new one. Average uses signed division truncating toward zero; the two- and three-sample denominators are positive literals.

## Reproduce

Run `z3 -smt2 contracts/v1/moving-average-i16-machine-arithmetic.smt2`. Require exactly nine `unsat` lines followed by three `sat` lines; unknown, timeout, additional output or a solver error is a failure. The fixture uses QF_BV with a 10-second per-query solver timeout. Local libz3 execution on 2026-12-02 UTC returned the expected sequence for Git blob `b2ac4eb259a12c9f99db5a695ee7b64cf5911c1e`, SHA-256 `f352e2e129d1cde406825300229478aa2a0682df1ce10dd20160e0254c77c6b7`.

## Scope

The nine obligations check full-window sum width equivalence, subtraction, replacement, three-sample division width equivalence, two-sample division width equivalence, replacement width equivalence, replacement quotient width equivalence, and quotient/remainder truncation laws for two and three samples. The three satisfiable mutation controls omit subtracting the oldest sample, substitute unsigned division, and use an incorrect divisor. These obligations range over all four arbitrary 16-bit input bitvectors, not just selected values. The proof is manually authored, not extracted from backend IR. It assumes a valid full window for replacement; reset, invalid input and state lifecycle belong to the separate transition model and guest tests.

## Per-backend adoption

Java, Rust, LLVM, Forge, Wasm, .NET, Cranelift and JS must independently compile the same semantic guest scenarios, establish exact artifact/source identity, and compare emitted observations with an independent FIFO oracle. Unsupported paths must reject without producing an artifact. Record native versus hosted execution, actual signed arithmetic, intermediate widths, and allocation observations separately. No backend execution, AOT, GC, actor isolation or runtime scheduling claim follows from this shared proof alone.
