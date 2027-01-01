# Testing Atto programs

Tests are Atto programs. They use the [`std/test`](../stdlib/std/test.atto) unit, which is written in
Atto too. [`tools/atto-guests`](../tools/atto-guests) compiles them with a real compiler, runs them and
checks what they report.

## Write a test

Put it in `tests/programs/<name>_test.atto`:

```atto
import module test from "atto.std/test";

fnc adds(): void {
  test.equal_int(4, 2 + 2);
  return;
}

pub fnc main(): int {
  let mut test.Suite suite = test.suite("arithmetic");
  suite.run("adds", adds);
  suite.run("refuses", || -> { test.throws("boom", || -> { throw! new Error("boom"); }); return; });
  suite.skip("divides", "not written yet");
  return suite.finish();
}
```

| Call | Meaning |
| --- | --- |
| `suite.run(title, body)` | Runs the case now. It passes if the body returns without an error. |
| `suite.skip(title, reason)` | Lists the case without running it. |
| `suite.finish()` | Prints the summary. Return its value from `main`: 0 if a case ran and none failed, otherwise 1. |
| `test.equal_int`, `equal_bool`, `equal_string`, `equal_ints` | The expected value comes first. |
| `test.is_true(value, what)`, `is_false` | `what` goes into the message. |
| `test.throws(message, body)` | The body must throw an error with exactly this message. |
| `test.fail(why)` | Fails the case. |
| `test.quiet_suite(name)` | Prints nothing; read `report()`. For testing tests. |

A failed check throws, which ends its case. The suite also catches the program's own errors, and then
runs the next case. Two cases with one title are a failure.

**Limits that come from the compilers:**

- On the native compilers a lambda can capture only numbers and bools. Compute text before the
  lambda, or call a function inside it.
- A body cannot wait. In a program with tasks, `main` waits first and the cases check the results, as in
  [`concurrency_test.atto`](../tests/programs/concurrency_test.atto).
- Some faults cannot be caught on some compilers. For example, reading past the end of an array stops a
  Wasm program. The summary is then missing, and the runner counts the program as failed.

## Run the tests

```sh
cargo run --manifest-path tools/atto-guests/Cargo.toml -- programs --backend rs-nominal \
  --compiler /path/to/atto-nominal-wasm --runner 'node tools/atto-guests/wasm-main.mjs'
```

`--program NAME` runs one program. The command fails unless every program passes. How to call each
compiler is in the [guest contract](../contracts/stdlib-guests-v1/README.md#run-the-guests). The library
units come from this checkout; `--library built-in` uses the ones that come with the compiler.

## What counts as a pass

Each case prints one line, and `finish()` prints the last one:

```text
ORES_TEST|PASS|arithmetic/adds|
ORES_TEST|FAIL|arithmetic/divides|expected 2, got 3
ORES_TEST|SUMMARY|total=2|passed=1|failed=1|skipped=0|filtered=0
```

This is the format that [`atto test`](https://github.com/atto-lang/atto-test.rs) reads. In names and
reasons `\`, `|` and line ends are written `\\`, `\p`, `\n` and `\r`.

A program passes only if the summary is there, agrees with the lines, comes last, and `main` returned 0.
An exit status alone is never enough.

`tests/programs/failing/` holds programs that must fail. Their `// must fail:` line gives the exact
reason, and they pass only when the runner reports that reason. They show that a wrong check, an
unfinished suite and a hidden failure are noticed.

## Recorded results

`contracts/stdlib-guests-v1/programs/<compiler>.tsv` holds the last recorded run, with the compiler's
commit on the first line. Write one with `--revision SHA --out FILE`. `atto-guests table` shows them all and
marks the ones that are out of date, and `atto-guests gate` compares a new run with a recorded one.

CI checks the runner and these files. It does not build the compilers, so it does not run the programs.
