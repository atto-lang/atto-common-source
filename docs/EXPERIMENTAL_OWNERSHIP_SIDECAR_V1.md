# Experimental ownership MIR sidecar v1

Status: **REFERENCE_ONLY / experimental**. Companion to the existing scalar
HIR/MIR experiment, not a replacement for its schema or a source-language
change. The new verifier does not execute a guest, validate physical memory
layout, or authenticate compiler evidence.

## Contract

One routine, plain decoded JSON object, exact fields:
`version: "atto-ownership-sidecar-v1-experimental"`,
`profile: "strict-owned-subset"`, `entry`, `slots`, `blocks`.

Slots carry `id`, nominal `type` and `allocation` (A1 stack, A2 arena,
A3 explicitly owned heap). All start empty. The sidecar checks declared
classes only, not whether code generation actually uses those classes.
A0 scalar values are outside this resource sidecar; A4 shared ownership
is unsupported; A5 mandatory tracing allocations are rejected in this slice.

Each block has `id`, `ops`, and `term`. Operations:

| Operation | Fields after op | Modeled rule |
| --- | --- | --- |
| acquire | slot | Requires empty slot; creates a new local owner |
| read | slot | Requires live owner, no exclusive loan |
| move | from, to | Requires live unloaned source and empty destination of same declared type/class |
| borrow | slot, loan, mode | Unique lexical site; read/read allowed, write exclusive |
| release | loan | Must release a currently live loan |
| drop | slot | Requires live unloaned owner |
| drop_if_owned | slot | Destroys only live owner; empty slot is inert |
| suspend | none | Rejects live loans and stack owners |

Terminators: jump (target), branch (yes/no), exit (kind, returns).
Branch explores both successors without using conditions. Exit kinds are
return/raise/cancel. Return must account for all remaining owners; no stack
owner escapes, no loans remain. Exceptional exits must own nothing. A2
return denotes ownership within a compatible arena, not cross-actor transfer;
physical domain compatibility must be established by a later adapter.

The verifier retains exact incoming ownership/loan state sets at joins and
revisits loops until finite fixed point. It rejects unreachable blocks and
states with no modeled exit path. Existence of an exit path is not liveness.
Limits: 16 slots, 64 blocks, 64 operations per block, 4096 distinct incoming
states. Exceeding a bound fails closed rather than losing information.

## Run

```sh
node experiments/ir_v1/ownership-sidecar-v1.mjs
```

Exports `verifyOwnershipMir` and `runTests`. Reference tests include
conditional destruction at a join, a bounded abstract loop, and a return
after suspension. Negative controls cover type mismatch, move/read/drop
violations, aliasing, stack escape, live loans, schema errors, state budget
and closed components.

## Adoption gates

1. LLVM: adapt only complete verified ownership CFGs; do not promote the
   existing straight-line trace's unsupported effects or guest flags.
2. Rust: compare ownership/drop edges emitted by the actual compiler, not
   a hand-authored shadow frontend.
3. Java/.NET/Forge: reconcile arena identity, native/managed allocation and
   suspension semantics with the same sidecar rules.
4. Cranelift/Wasm/JS: report unsupported profiles explicitly; do not infer
   ownership or zero-GC from scalar erasure.
5. Next version must bind stable source, routine, compiler and artifact
   identities, verify trace completeness and establish actual emitted
   allocation/destruction correspondence. Production adapters are NOT
   EXECUTED, and this sidecar alone cannot establish strict zero-GC, full AOT,
   cross-domain provenance, exception atomicity, or weak-memory correctness.

The existing scalar schema and language authority remain unchanged. No
private-source export or alternate-organization CI is authorized by this
reference contract.
