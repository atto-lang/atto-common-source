# State machine declaration analysis v1

Experimental reference for [atto-spec #946](https://github.com/atto-lang/atto-spec/pull/946).
The Order fixture comes from spec revision 8f02cb1d837e28c7b86128c850d9fae5438f0c11.
The C++20 header is usable by native frontends. Other implementations can consume the same declaration and black-box tests without linking C++.

Run `python3 shared/state_machine_v1/check.py /path/to/oresforge` against a compiler with the new command. The adapter invokes `machine-graph-v1 file.atto`. Success returns exit 0 and one JSON graph. A graph or syntax failure returns exit 1, empty stdout and a diagnostic of the form `E_SM_UNKNOWN_STATE at byte 17`. Offsets are zero-based UTF-8 byte offsets. Callers must validate source encoding before calling analyze.

The input is one declaration. The subset accepts ASCII identifiers, simple unresolved field type names, line comments, empty payloads, forward references, self edges and cycles. Limits are 64 KiB input, 128 bytes per identifier, 256 states, 64 fields per state and 1024 edges. These are implementation budgets for this profile. There is one initial state. The initial and terminal modifiers are mutually exclusive. Each nonterminal needs a successor. All states must be reachable. A reachable cycle need never terminate.

The JSON schema discriminator is atto.machine.graph.v1. It carries the machine name, ordered states (name, offset, kind and fields), and ordered edges (from, to, offset of the source name). Fields record name, offset of the field name and unresolved type spelling. The result establishes graph well-formedness only. Never use it to mint a live owner, authorize a transition, assume a field type exists, or mark an ownership, effect, payload, capability or liveness obligation as proven.

The checker exercises the proposed Order example, UTF-8 comment offsets, a forward self-loop, 16 diagnostic cases and all 512 directed graphs on a fixed three-state set. It uses transitive closure independently of the reference worklist. A pass qualifies only this analysis interface on the tested compiler revision.

## Executable scalar profile

The optional typed.hpp pass accepts one declaration followed by one main with one to four int or distinct int parameters. See consume.atto. Each const binding is a new owner. Only the initial constructor starts a chain. Subsequent state constructors require an adjacent take! prefix followed by whitespace and the current owner. Old bindings are inaccessible. Matching int fields transfer by name. Other destination fields require int arguments in declaration order. Unretained scalar fields need no destructor. A terminal owner must supply the returned field. The compiler rejects unresolved field types, a live nonterminal at exit, a second owner chain, and reuse after transfer.

This profile has no effects, general control flow, external identities, fallible transitions, implicit grants or resource drops. Its typed IR records a predecessor index, state index, field-to-parameter mapping and retention bit per step. Once checked, the result is a parameter projection or a conditional choice between two projections. The target must never use this erasure for effectful or fallible transitions. Order.Paid(...) is pilot syntax, pending language review.

Run the Forge CLI with `run-machine-v1 consume.atto 17 42 99` or `emit-machine-asm-v1 x86_64 consume.atto`. Run the following commands from this directory on Linux x86-64.

~~~sh
python3 consume_test.py /path/to/oresforge
g++ -std=c++20 -Wall -Wextra -Werror portable.cpp -o /tmp/atto-machine-reference
python3 portable_test.py /tmp/atto-machine-reference
python3 check_actor.py
~~~

The independent target emitters share the typed frontend and take ASCII source on stdin. LLVM 19 MCJIT and Node WebAssembly execute the results. This is reference lowering only. The actor model uses libz3 and assumes an atomic serialized writer, authenticated inputs, and an authoritative freshness predicate. It checks one abstract step, independent of code generation. The returned source in the model is the caller's local obligation on rejection, never a renewed right to publish a stale revision. No actor runtime, durable delivery, authentication implementation or progress proof is implied.

### Named transitions and path checking

The executable pilot accepts local declarations such as `define distinct ReceiptId = int;`. Parameter, retained field and return types must agree by nominal identity before erasure to the i64 ABI. The host supplies the typed arguments. This does not validate external identities or support arbitrary class payloads.

See named.atto for `transition pay: Pending -> Paid;`. An operation name must be unique and distinct from all state names. Once named, an edge requires that exact operation. Calling the destination constructor directly fails. Anonymous edges retain their prior spelling.

The branch.atto fixture exercises statement mode with `if decision eq 0 do ... else ... fi`. Each arm must explicitly exit via return or caret in this terminal profile. The value_branch.atto fixture uses `return if decision eq 0 then ... else ... fi` with implicit field values. The callable tail may omit the outer return. Redundant return and caret markers are accepted. A binding initializer may be followed by returning its result or a compatible parameter. An explicit arm exit bypasses that continuation. Nested conditionals and arbitrary continuation expressions are outside the pilot. Each branch starts with an independent copy of the compiler's ownership facts. Both branches must finish with a valid terminal owner and matching return type. A local actor session selects the path at construction using the immutable arguments. A denied request leaves the revision unchanged. The same unrevoked grant can retry the expected operation. This covers local denial only. No external payment is attempted.

The portable and solver commands above run in atto-common-source. Forge uses the shared compiler headers and guest corpus and adds the local mailbox session tests.

### Recoverable guarded transition pilot

See recover.atto for the experimental guard and match syntax. A named edge can require one destination int field to satisfy `where receipt neq 0`. A guarded edge requires a direct match with Success and Failure arms in that order. The failure reason is implicit in the single nonzero check and must be discarded with an underscore. The pilot does not yet expose a general TransitionResult type or user-defined error payload.

The checker stages the successor separately. Success owns only the successor. Failure receives the original state and field slots under a new binding, with the original spelling permanently moved. Both arms must settle the owner before returning. Only the selected path executes. The local actor adapter chooses the valid path from immutable arguments before granting its next edge. A failed guard never grants payment and cancellation requires its own authorization.

The example uses zero solely as a local validation failure. A nonzero integer provides no evidence of payment. The mechanism does not cover external calls, timeouts, unwinding, cancellation of a suspended operation, or resources with destructors.
