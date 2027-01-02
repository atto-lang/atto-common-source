# Guest programs for shared library units

A shared unit is useful only on the compilers that can run it. This contract records which
compilers do. Each unit gets one small program, a guest, that checks its behaviour. The same
guest runs on every compiler.

## Write a guest

Put it in `tests/fixtures/guests/<name>.atto`. If two units share a name, use the full path
instead, for example `tests/fixtures/guests/core/reactive.atto`.

- The guest is appended to its unit, so it can call the unit's functions directly, or through
  the module name when the unit starts with `define module`.
- `main` returns 42 when every check passes. Any other value names the first check that failed.
  Keep the values between 2 and 255, and never let a computed value reach 42: some compilers pass `main`'s result on as an exit status, where
  1 usually means that the program crashed.
- Check what the unit's comments promise, including refused calls and values at the limits. Calling
  the unit's own `self_test()` is a start, not a replacement.
- Do not use `/` on integers. `int / int` gives a double
  ([atto-spec#1206](https://github.com/atto-lang/atto-spec/pull/1206)).

## Write a whole program

A rule that needs several units goes into `tests/fixtures/library-programs/<name>.atto`. Such a
program imports what it needs, as a user would, and its `main` also returns 42. Its name for the
tool is `programs/<name>`.

Most of these programs make random calls with `core/property` and compare every answer with the
simplest way to get the same one, or check a rule such as `(a + b) - b == a`. The random numbers
come from a fixed seed, so a run always does the same. Before you add one, make a deliberate mistake
in the unit and see that the program notices it.

The programs about members that the language supplies, such as `option.map(f)`, are in
[`virtual-members-v1`](../virtual-members-v1/README.md). Their names for the tool are `members/<name>` and
`members/refused/<name>`. `--unit members/` runs all of them.

## Run the guests

```sh
cargo run --manifest-path tools/atto-guests/Cargo.toml -- run --backend rs \
  --compiler /path/to/attoc --runner 'node tools/atto-guests/wasm-main.mjs' \
  --revision <compiler commit> --out /tmp/rs.tsv
```

By default the unit's text becomes part of the program, so the results say what the compiler can
compile. With `--library built-in` the program instead imports the unit from the compiler
(`import module map from alloc.map;`), as a user's program does. Use it to check that a unit
can also be imported. The recorded results are made without this option.

`std.distributed.transaction`, `std.env`, `std.fs` and `std.http` are always imported from the compiler, with or without the option. They
call operations of the host (`host_actors.call`, `env.get`, `host_fs.read_text`, `host_http.get`), and a compiler allows those
calls only in its own copy of the file. For these units a run therefore tests the copy that the compiler ships.

### Without an operating system

`core` and `alloc` may not need an operating system. A WebAssembly program lists everything it wants
from outside, so this can be checked. Run the `core` and `alloc` guests with this runner, which offers
nothing and refuses a program that wants something:

```sh
  --runner 'node tools/atto-guests/wasm-main.mjs --no-host'
```

On 2027-01-01, with `rs-nominal`, 88 of 90 `core` guests, 47 of 49 `alloc` guests
and all 5 `actor` guests passed this way.
The compiler does not accept the other four files yet: `core/int_methods`, `core/measure`,
`alloc/callable` and `alloc/string_methods`. An `alloc` program still needs memory, which the
WebAssembly module brings itself.

`backends.tsv` says how each compiler builds and runs a program. For Java the compiler is
`java -cp <classes and jars> dev.oreslang.launcher.OresMain`. For LLVM it is
`env ORESLANG_LLVMC=<oreslang-llvmc> ORES_NO_GC_IR_AUDIT=<audit tool> bash <atto-source.llvm>/scripts/compile-aot.sh`.
`llvm-nominal` is the other compiler in that repository, the one that compiles classes and interfaces:
`env CC=<clang from LLVM 22> sh <atto-source.llvm>/scripts/compile-nominal-aot.sh <atto-llvm>`.
`rs-nominal` is the compiler in `nominal/wasm` of atto-source.rs, which also compiles classes and interfaces. Run it like `rs`,
with `atto-nominal-wasm` as the compiler.
`graal` is run like Java, with the classes from atto-source.graal.
For Cranelift it is `env ATTO_NATIVE_RUNTIME=<runtime> sh <atto-source.cranelift>/scripts/compile-nominal-aot.sh <orescranelift>`,
where the runtime is `src/main/cpp/oreslang/runtime` in atto-source.llvm.
For .NET it is `<atto-source.net>/scripts/compile-shared-program.sh <compiler folder> <runtime folder>`; the script
says how to build both folders. It runs programs on CoreCLR, so it does not check NativeAOT.
Imported units are copied to the folder `units`
below the program, and `"atto.<unit>"` imports point to those copies, so a run always tests the sources in
this checkout, not the ones a compiler ships. A unit that declares no module is imported there with
`import namespace`, because `import module` may only name a declared module.

| Status | Meaning |
| --- | --- |
| `pass` | The guest ran and returned 42 |
| `fail` | It returned another value, or crashed |
| `rejected` | The compiler did not accept the unit with its guest |
| `timeout` | The compiler or the guest did not finish in time |

A `rejected` unit is a gap in that compiler or a mistake in the unit. It says nothing about the
unit's behaviour.

## Find memory that is not given back

`memory` takes the options of `run`, without `--revision` and `--out`. It builds every guest twice,
with its `main` in a loop of N and of 10 N rounds (`--rounds`, default 1000), and compares the
largest memory of the two runs. Code that frees what it takes needs the same for both. The command
fails if a guest needs over 1 MiB more, and prints how many bytes each round leaves behind.

```sh
cargo run --release --manifest-path tools/atto-guests/Cargo.toml -- memory --backend llvm-nominal \
  --compiler 'env CC=clang sh <atto-source.llvm>/scripts/compile-nominal-aot.sh <atto-llvm>' --rounds 200
```

For `rs` and `rs-nominal` add `--memory` to the runner
(`node tools/atto-guests/wasm-main.mjs --memory`), so that it reports the memory of the WebAssembly
module and not that of Node. Use the check for compilers to native code and WebAssembly. On the JVM
and CoreCLR the collector and the JIT decide how large a process gets, so the numbers say little.

## Measure how long library code takes

The programs in `tests/fixtures/library-benchmarks` do a fixed amount of work with the library: sort
numbers, count in a map, move numbers through a queue, build a line of text, check a JSON document,
read the head of a request, and hash bytes. Five more measure arrays of objects: read one field of an
ordinary array and of an inverted one, call a method on each row, compare the text of each row, and
sort the rows by a column. Each has a `fnc work(int round): int`, and a `main` that
checks what `work` returns.

```sh
atto-guests bench --backend llvm-nominal --compiler '...' --out new.tsv
atto-guests slower --baseline old.tsv --results new.tsv --percent 25
```

`bench` calls `work` as often as it takes to fill 0.4 seconds (`--goal`, in milliseconds), runs that
program five times, and prints the time of one round in the fastest run. It reads the time of the
processor, which other programs disturb less than the time on the clock, and subtracts what a run
with one round takes. The percentage after each name says how much longer the slowest run took: if it
is high, measure again on a quieter machine.

`slower` fails if a benchmark takes over 25% longer than before, or has no result any more. Compare
only results from the same machine. With a JIT, the time includes the slower first rounds, so use a
larger `--goal` there.

`bench --against '...'` takes the command of another compiler, for example last week's, and measures
each benchmark with both, one after the other. It fails if one takes over 25% longer on the compiler
of `--compiler`, or runs only on the other. A benchmark that looks slower is measured up to three
times, so one busy moment does not fail the check.

To add a benchmark, add a program with both functions. The answer of `work` has to depend on
`round` and on everything that is measured, or the compiler may leave work out.

## Recorded results

`results/<backend>.tsv` holds the last recorded run. Each row carries digests of the unit with its
imports and of the guest, so `atto-guests table` shows a row as out of date once either changes.
`atto-guests gate --baseline <recorded> --results <new>` fails when a unit that passed no longer
does.

These files are records, not proof for other compiler versions. The compiler commit is on the first
line of each file.

## Suites

A suite is a program with named cases. Suites are in `tests/suites`, and their names for the tool are
`suites/<name>` and `suites/failing/<name>`. They are judged by the lines they print, not by 42.
See [Testing Atto programs](../../docs/TESTING.md).
