# State machine declaration analysis v1

Experimental reference for [atto-spec #946](https://github.com/atto-lang/atto-spec/pull/946).
The Order fixture comes from spec revision 8f02cb1d837e28c7b86128c850d9fae5438f0c11.
The C++20 header is usable by native frontends. Other implementations can consume the same declaration and black-box tests without linking C++.

Run `python3 shared/state_machine_v1/check.py /path/to/oresforge` against a compiler with the new command. The adapter invokes `machine-graph-v1 file.atto`. Success returns exit 0 and one JSON graph. A graph or syntax failure returns exit 1, empty stdout and a diagnostic of the form `E_SM_UNKNOWN_STATE at byte 17`. Offsets are zero-based UTF-8 byte offsets. Callers must validate source encoding before calling analyze.

The input is one declaration. The subset accepts ASCII identifiers, simple unresolved field type names, line comments, empty payloads, forward references, self edges and cycles. Limits are 64 KiB input, 128 bytes per identifier, 256 states, 64 fields per state and 1024 edges. These are implementation budgets for this profile. There is one initial state. The initial and terminal modifiers are mutually exclusive. Each nonterminal needs a successor. All states must be reachable. A reachable cycle need never terminate.

The JSON schema discriminator is atto.machine.graph.v1. It carries the machine name, ordered states (name, offset, kind and fields), and ordered edges (from, to, offset of the source name). Fields record name, offset of the field name and unresolved type spelling. The result establishes graph well-formedness only. Never use it to mint a live owner, authorize a transition, assume a field type exists, or mark an ownership, effect, payload, capability or liveness obligation as proven.

The checker exercises the proposed Order example, UTF-8 comment offsets, a forward self-loop, 24 diagnostic cases and all 512 directed graphs on a fixed three-state set. It uses transitive closure independently of the reference worklist. A pass qualifies only this analysis interface on the tested compiler revision.

## Executable scalar profile

The optional typed.hpp pass accepts one declaration followed by one main with one to four int or distinct int parameters. See consume.atto. Each const binding is a new owner. Only the initial constructor starts a chain. Subsequent state constructors require an adjacent take! prefix followed by whitespace and the current owner. Old bindings are inaccessible. Matching int fields transfer by name. Other destination fields require int arguments in declaration order. Unretained scalar fields need no destructor. A terminal owner must supply the returned field. The compiler rejects unresolved field types, a live nonterminal at exit, a second owner chain, and reuse after transfer.

Outside the guarded pilot below this profile has no effects, general control flow, external identities, fallible transitions, implicit grants or resource drops. Its typed IR records a predecessor index, state index, field-to-parameter mapping and retention bit per step. Once checked, the result is a parameter projection or a decision tree over parameter projections. The target must never use this erasure for effectful or fallible transitions. Order.Paid(...) is pilot syntax, pending language review.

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

The branch.atto fixture exercises statement mode with `if decision eq 0 do ... else ... fi`. Each arm must explicitly exit via return or caret in this terminal profile. The value_branch.atto fixture uses `return if decision eq 0 then ... else ... fi` with implicit field values. The callable tail may omit the outer return. Redundant return and caret markers are accepted. A binding initializer may be followed by returning its result or a compatible parameter. An explicit arm exit bypasses that continuation. Nested conditionals are supported. Arbitrary continuation expressions are outside the pilot. Each branch starts with an independent copy of the compiler's ownership facts. For scalar branches each path must finish with a valid terminal owner and matching return type. A local actor session selects the path at construction using the immutable arguments. A denied request leaves the revision unchanged. The same unrevoked grant can retry the expected operation. This covers local denial only. No external payment is attempted.

The portable and solver commands above run in atto-common-source. Forge uses the shared compiler headers and guest corpus and adds the local mailbox session tests.

### Recoverable guarded transition pilot

See recover.atto for the experimental guard and match syntax. A named edge can require one destination int field to satisfy `where receipt neq 0`. A guarded edge requires an exhaustive match with Success and Failure arms in that order. Failure(original, _) discards the error. Failure(original, failure) binds a NonZeroGuardError in that arm alone. Its int field failure.rejected_value can supply a transition argument, as in typed_failure.atto. The error cannot act as an owner. See the extensions below for named results and custom errors.

The checker stages the successor separately. Success owns only the successor. Failure receives the original state and field slots under a new binding, with the original spelling permanently moved. Both arms must settle the owner before returning. Only the selected path executes. The local actor adapter chooses the valid path from immutable arguments before granting its next edge. A failed guard never grants payment and cancellation requires its own authorization.

The example uses zero solely as a local validation failure. A nonzero integer provides no evidence of payment. The mechanism does not cover external calls, timeouts, unwinding, cancellation of a suspended operation, or resources with destructors.

### Named linear results and scoped grants

In result.atto, the guarded call consumes pending and binds a single result.
After any explicit local transfers, consume the live result with `match take! attempt over`. The match
can be the implicit callable tail or use return or caret. The compiler rejects
aliases, early exits, use as an owner, and reuse of either consumed name.
Both arms must settle their respective owners. The typed IR records the
operation, optional binding, original index in owners and staged successor
index in else_owners. A direct match still works. No result object is allocated
in the scalar ABI. Storing results across suspension is outside this pilot.

The Forge local controller now requires `issue("pay")` or another explicit
operation. Grant issuance checks the immutable selected path and revision.
After a zero receipt, asking for pay fails. The issuer must separately authorize
cancel. The action is rechecked at publication and copies share revocation.
Anonymous edges use the destination spelling. The model adds two guarded
publication checks and three witnesses, including a graph-legal payment that
the receipt guard excludes. This models one local step with a trusted issuer.

### User-defined scalar failure payloads

The experimental error.atto fixture declares a local enum before the machine.
Each variant carries 1 to 64 named int or previously declared distinct int fields.
The edge clause `where receipt neq 0 fails PaymentError.Declined(reason)`
chooses one variant statically. On zero, copy reason from the original owner
into Declined.code. The source name refers to a field of the predecessor,
never a parameter or staged successor. Nominal types must agree even if main
never calls the operation. The graph command records the unresolved type,
variant and source. Only the typed pass resolves the enum declaration.

The Failure arm may project failure.code as a transition argument or discard
the error with _. Only the declared variant's field is available. The owner
must still be settled exactly once. The result IR retains the error type,
variant, field type, field name and source slot even if discarded. The scalar
emitters need no additional runtime tag because the operation fixes the variant.
Guards without a fails clause retain NonZeroGuardError.rejected_value.

This pilot does not support dynamic variant selection, destructors, stored
results, distributed outcomes or throwing arbitrary enum values.

### Multiple error fields

In multi_error.atto the edge selects Declined(reason, amount). The first
source initializes code and the second initializes requested. Both refer to
fields of Pending. Declaration order determines construction, while recovery
projects fields by name in any order. Each projected field keeps its nominal
type. This check runs even on unused edges. Repeated scalar sources are safe
to copy. These rules do not authorize copying resources.

The graph JSON keeps failure.source for one field and emits an ordered
failure.sources array for multiple fields. The typed IR stores one slot per
field. The same scalar projection lowering applies to each slot.

### Typed local transfers

The forward.atto pilot permits an explicit result type on the guarded binding
or on any transfer. The checker compares the machine, successor state,
predecessor state and nominal error type with the selected edge. Without an
annotation the same type is inferred. Built-in guards use NonZeroGuardError.

    const TransitionResult<Order<Paid>, Order<Pending>, PaymentError> attempt = Order.pay(take! pending, receipt);
    const forwarded = take! attempt;
    return match take! forwarded over

Each transfer invalidates its input and reserves the new name in both arms.
The IR keeps the original binding and the ordered transfer destinations.
Only the last name can be matched. Transfers do not advance actor revisions
or allocate guest storage. The local pilot permits up to 256 transfers and
requires a final exhaustive match. Storage in collections and suspension with
a live result remain unsupported.

### Consuming helper calls

In relay.atto, relay takes one result by ownership and returns exactly that
input via take!. Its input and output must identify the same guarded edge
types, even for an uncalled helper. The caller consumes the live binding in
the argument and must bind the returned value to a fresh name.

    const forwarded = relay(take! attempt);
    return match take! forwarded over

Up to 64 helpers in total may precede main. Each identity body consists only of a consuming
return with optional return or caret marker. No aliases, nested calls inside
the helper, side effects or alternate returns are allowed. The checker records
the helper name by transfer index. Scalar lowering erases these identity calls
after checking. This is not an ABI for arbitrary owned results.

### Settling a result inside a helper

The settle.atto fixture passes a live result through relay and then calls
`return settle(take! forwarded);`. A scalar consumer accepts one concrete
TransitionResult by ownership. Its entire body matches that parameter by
take! and returns a terminal projection on both paths. It may consume the
recovered original and use typed error fields to reach a terminal state.

The checker validates the body against the declared edge even if unused.
At a call it checks the same arms using the actual payload slots in a fresh
lexical scope. Caller variables are unavailable. The IR records the consumer
separately from identity transfers. Calls neither mint actor grants nor add
state revisions. Scalar lowering specializes the checked branches at the call
site. This pilot only accepts a tail call in main, without recursion, extra
arguments, side effects or a separately linked calling convention.


### Nested terminal paths

In nested.atto each branch starts with its own copy of the incoming owner
and consumed-name history. Every leaf must settle the owner and return a
field of the declared type, even if repeated guards make the leaf unreachable.
Nested value branches use then with an optional return or caret. Nested do
statements require explicit exits at the leaves. A direct guarded match can
finish a conditional arm. Within a binding initializer, explicit exits bypass
the subsequent return and implicit values flow into it.

For a conditional the decisions vector is authoritative. Its last entry is
the root. The zero and nonzero indices point to earlier entries in left-to-right
postorder. Leaves carry their own owner paths and scalar slots. Actor sessions
select one leaf using the argument snapshot before issuing grants. Checking
an unselected path never grants its operations. Pure scalar emitters may use
select instructions because projections have no side effects.

The pilot admits up to eight nested if levels and 127 decision entries including
leaves. Loops remain outside this profile.

### Joining live owners

In join.atto, pay_card and pay_cash both consume pending and produce Paid.
The shared ship operation takes paid once and retains the chosen receipt
by field name. Distinct named infallible operations can share endpoints.
An anonymous or guarded edge still needs an exclusive endpoint pair.

A conditional initializer may yield a transition directly or transfer an
existing owner with `take! tmp;`. All continuing paths must yield the same
state. An explicit scalar return or caret exits the function and bypasses
the join. Arm locals do not escape. The old owner stays consumed even
when both arms only rename it.

OwnerJoin records the destination binding, state and incoming leaf/owner
indices. The checker specializes continuations per incoming path, bounded
by 256 owners per path. A single live owner may cross several consecutive
joins before reaching a terminal projection or a guarded result match.
See [sequential joins](sequential.md) for limits and examples.

### In-process host compiler

The C API in machine_abi.h invokes the same typed checker and v1 scalar
projection as portable.cpp. Accept only the returned span. Negative lengths
carry semantic diagnostics, zero signals a host failure. The compiler does
not read files, run commands or retain pointers. Input is ASCII, up to
65536 bytes. The API is for build hosts, never for granting actor authority.

Build on Linux with a trusted compiler installation and a JDK with JNI headers.

```sh
g++ -std=c++20 -O2 -Wall -Wextra -Werror -fPIC -c machine_abi.cpp -o machine_abi.o
ar rcs libatto_machine_v1.a machine_abi.o
g++ -std=c++20 -O2 -Wall -Wextra -Werror -fPIC -shared \
  -I"$JAVA_HOME/include" -I"$JAVA_HOME/include/linux" \
  machine_abi.o machine_jni.cpp -o libatto_machine_v1.so
python3 -O machine_abi_test.py ./libatto_machine_v1.so
```

For a C-only shared library, link machine_abi.o alone. Rebuild after
changing the checker. Keep libraries in a trusted host directory.

For managed tests, set JAVA_HOME and PATH to JDK 25 and TRUFFLE_CP to an
absolute classpath containing Truffle and its runtime dependencies. Match
the Truffle release to the Native Image builder. Each command compiles
the selected repository's MachineSource, MachineV1 and MachineTarget files.
Add --native to require Native Image. A missing tool or failed image fails
the suite. Java generates guest classes, then runs a guest-only JAR and
optionally compiles that guest to native code. Graal executes a Truffle tree
and optionally compiles its host into a native executable. The latter does
not establish guest AOT or optimized code generation. These are backend
component tests, not end-to-end tests of a packaged OresMain launcher.

```sh
python3 -O managed_execution_test.py java /path/to/atto-source.java "$PWD" --native
python3 -O managed_execution_test.py graal /path/to/atto-source.graal "$PWD" --native
```

### Scalar target execution

Build the standalone checked emitter and select one target per run.

```sh
g++ -std=c++20 -Wall -Wextra -Werror portable.cpp -o emit
python3 -O portable_test.py ./emit
for target in c java net rust; do
  python3 -O target_test.py "$target" ./emit "$target" || exit 1
done
```

The second runner takes a target and an explicit compiler command. It sends
one ASCII guest on stdin. Success must emit only a translation unit with
entry and signed 64-bit arguments. Semantic rejection requires exit 1, no
output and the expected diagnostic with an in-range byte offset. Missing
tools fail the run. C uses C11 and UBSan, Java uses the JDK compiler and JVM
verification, net uses C# and Mono, and Rust uses rustc. The JS adapter
expects an ES module with a named entry export and BigInt values. Cases are
batched under unique names for host compilation. These tests qualify only
the selected command. They cannot certify a separate compiler or Native AOT.

The projection command is a build-time interface for scalar code generators.
After checking the complete program it emits one LF-terminated ASCII line
such as `atto.scalar.projection.v1 3 p0 p2 z1`. Arity is 1 through 4.
Each pN pushes parameter N. Each zN pops the nonzero and then zero values,
selecting the latter when argument N equals zero. A maximum of 127 operations
must leave exactly one result. Slots are zero-based. This erased representation
does not carry capabilities and must never authorize an actor operation.
