# Collection window conformance

Generate once into a fresh directory. Each adapter receives the same guest
files. Run from this directory with Python 3.10+, Bash, Node, rustc, a JDK
supporting release 22, and .NET 10.

Build each checkout first. Use Maven test-compile for Java, a Release build
of verification/Ores.Net.Tests for .NET, and Cargo debug builds for attoc,
orescranelift and nominal-compiler/atto-llvm. Set JAVA_DEPS to the absolute
classpath from Maven dependency:build-classpath. Keep builds unchanged
until the runners finish.

```sh
out=$(mktemp -d)
python3 -B matrix.py "$out"
for backend in java net rs cranelift llvm
do
    bash run.sh "$backend" "$CHECKOUTS/atto-source.$backend" "$out"
done
python3 -B matrix.py "$out" --report
```

The last command writes report.json and exits nonzero for failed or
unverified cases. A missing observation, duplicate ID or changed guest
invalidates the report. Revisions identify the checkout and any tracked
diff at launch. They cannot verify that a prebuilt binary is current.

Java runs the linked program on the JVM. .NET emits a library and calls
it on the CLR. Rust emits Wasm for Node. The native runners use the
compiler's own object linker and execution helper. A native checked
failure identifies a guest trap without distinguishing its cause.
Static bounds rejections are recorded separately from runtime failures.
The primitive probes check unqualified declarations only. They give
no evidence of numeric width, overflow behavior or ABI compatibility.
A rejected mixed tuple index requires the constant-index control to pass.
A generic rejection cannot prove a borrowing rule.

## Integer width comparison

Generate a separate directory with `python3 -B matrix.py "$widths" --widths`.
Run the same five adapters above with that directory as their output, then
run `python3 -B matrix.py "$widths" --widths --report`. Keep this directory
separate from the collection fixtures.

The 162 guests cover 18 unqualified spellings. They check both endpoints,
the two adjacent invalid literals, a mutable sum, a function using the
short and long names together, overflow, underflow and an intermediate
overflow whose final mathematical result would fit. A negative result
requires both endpoint controls and the mutable sum to succeed for that
spelling. Generic traps, unrelated exceptions and rejected type names
remain unverified. Exit status 42 is the success sentinel for positives.

To identify the guest error independently, use a third directory and
replace `--widths` with `--caught` during generation and reporting.
These 54 programs repeat each arithmetic failure inside a guest handler.
Only a caught error with message `integer overflow` or `ORES_I64_OVERFLOW` returns 42. A runtime
trap, a different message or unsupported exception handling fails this
additional check. The original width results stay separate.
