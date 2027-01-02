# Fixed-output reactor IR, signed 64-bit profile v1

This data-only candidate implements a subset of [atto-spec #1387](https://github.com/atto-lang/atto-spec/pull/1387).
It represents a sealed transactional graph with eager outputs. Existing lazy
Signal and Computed graphs, non-rollback batch, I/O reactors and their compiler
paths keep their own semantics. This format contains no actor handles.

Run `node --test tests/reactor-i64-v1.test.mjs` from the repository root.
The [reference lowering](../../../src/reactor-i64-v1.mjs) accepts JSON text
and returns the schedule, worst-case instruction count, operand count and an
initializer. It is a host reference, with no direct .atto compiler integration.

## Representation

The top-level tuple is `["reactor-i64-v1", functions, nodes, outputs]`.
Use JSON arrays throughout, with distinct function and node namespaces.
Names match `[a-z][a-z0-9_]{0,127}`. Payloads and seeds are canonical signed
decimal strings. Negative zero, leading zeroes and values outside signed i64
are invalid. Arity and parameter index are small nonnegative JSON integers.

Each function is `[name, arity, instructions]`. The operand stack starts empty.

| Instruction | Meaning |
| --- | --- |
| `["arg", index]` | Push the copied argument at this zero-based index |
| `["lit", value]` | Push a checked signed constant |
| `["add"]`, `["sub"]`, `["mul"]` | Pop right then left, check the result before pushing it |
| `["call", name]` | Consume exactly the target arity in argument order and push its result |

The final stack contains exactly one i64. The verifier walks all function
bodies before instantiation. Every reachable callee must resolve statically.
Recursive components, dynamic dispatch, external capabilities, captures,
borrows and any unrecognized instruction fail admission. No user-provided
effect summary can waive a check. In this profile purity follows from the
closed instruction set. The frontend must still check source effects, moves,
projection lifetimes and actor isolation **before** lowering to this form.
A backend must prove that its lowering did not omit effects or duplicate moves.

| Node | Meaning |
| --- | --- |
| `["source", name, value]` | Input with initial value |
| `["map", name, function, [edge]]` | Unary transform |
| `["combine", name, function, edges]` | Ordered application with 2–32 inputs |

Each edge is a name for the current stage or `["delay", name, seed]` for
the previous commit. Validate all names, then ignore only seeded delayed
edges during cycle detection. Preload all sources and process ready derived
nodes in ascending ASCII order. Count repeated operands separately for storage
and once for ordering. Outputs are a nonempty list of distinct node names in
delivery order.

## Sealing and execution

The validator caps each encoded input at 131,072 UTF-16 code units, 128 functions,
256 instructions per function, 32 arguments, 64 operand slots per frame,
32 frames, 256 nodes and 1,024 edge slots. Count each instruction plus all
callee costs at every call site, including repeated calls. Reject any routine
or graph over 65,536 instructions. These are structural limits. They provide
neither a clock deadline nor a bound on retained host snapshots.

Instantiation evaluates once at epoch zero with no output batch. A subsequent
update accepts a nonempty array of distinct `[source, value]` pairs. Lower a
transaction to private staging, checked application of the schedule, output
preparation and one snapshot replacement. Failure discards the entire stage.
Every successful update increments the unsigned 64-bit epoch. Per-node versions
only advance for changed values. Overflow refuses the operation before commit.

The [feedback example](feedback.json) expects the following trace.

| Assignments | Epoch | Output tuple |
| --- | ---: | --- |
| Initialization | 0 | None |
| `[["a","2"],["x","3"]]` | 1 | 7, 14 |
| `[["a","9223372036854775807"]]` | 1 | No publication |
| `[["a","2"]]` | 2 | 7, 24 |

Each instance is local to its owner. Only immutable scalars may be copied as
data across isolation boundaries. Graph handles, JS objects and functions
are never part of the wire representation. The reference does not implement
subscription credit, actor lifecycle, general memory accounting or real-time
execution. The existing scalar admission helpers in `stdlib/core/reactive.atto`,
`stdlib/alloc/reactive.atto` and `stdlib/std/reactive.atto` remain unchanged.
