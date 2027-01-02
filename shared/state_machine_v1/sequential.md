# Sequential owner joins in the v1 scalar profile

Run from shared/state_machine_v1 with FORGE set to the absolute Forge executable path.

```sh
"$FORGE" check sequential.atto
"$FORGE" run sequential.atto 7 0 13
"$FORGE" emit-asm x86_64 sequential.atto > guest.s
python3 -O consume_test.py "$FORGE"
c++ -std=c++20 -Wall -Wextra -Werror join_ir_test.cpp -o /tmp/check-joins
/tmp/check-joins
```

The example returns 7 for card payment and 13 when the middle argument is nonzero.
The native entry takes three signed 64-bit arguments. The CLI run command evaluates
the checked scalar projection. Native execution is tested separately by assembling,
linking and calling the emitted function.

Every continuing arm supplies exactly one live owner of the same state. An arm
that explicitly returns a scalar skips later joins. A subsequent guarded transition
can match directly or bind a result before matching. Failure recovers the original
payload under a fresh name. All earlier bindings stay moved. Repeated return
markers denote one exit.

TypedProgram.joins records joins in source order. Each input identifies a final
leaf and its incoming owner slot. The first join is also available in join for
v1 consumers. Expansion preserves postorder, checks both sides even for repeated
guards, and rejects trees beyond 127 nodes or eight nested conditional levels.

This profile accepts a leading machine declaration, optionally preceded by
distinct and error enum declarations. It does not support arbitrary mixed modules,
loops, or general actor protocols. The external projection is scalar-only.
Java and Graal share a host projection implementation at the split. Test each
repository independently. Running generated classes on the JVM establishes
neither Truffle execution nor Native Image qualification.

## Split managed host checks

Place independent atto-source.java and atto-source.graal trees under the
same parent and run the paired suite from this directory with JDK 21.

```sh
c++ -std=c++20 -Wall -Wextra -Werror portable.cpp -o /tmp/emit-machine
python3 -O managed_projection_test.py /tmp/emit-machine /path/to/parent
```

Each row compiles its own MachineV1.java into a fresh classpath. The runner
prints the SHA-256 of each source snapshot. Identical content is valid, but
a missing file or two paths to the same file fail the suite. Each helper
calls the same external checker. The suite uses target_test.py to compile and
run generated classes and compare diagnostics. It does not invoke OresMain
or establish the origin of the local trees. Pin both checkouts separately.
