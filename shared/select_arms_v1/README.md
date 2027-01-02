# Portable select arms v1

One pass that checks a small `select` program and rewrites it as ordinary scalar
Atto, in the language each compiler is written in. The contract is atto-spec
`language/select-arms-portable-v1.md`. To learn how to use select arms, read the
[guide](GUIDE.md).

| File | Used by |
| --- | --- |
| `select_arms_v1.rs` | atto-source.c, .cranelift, .llvm (Rust compiler), .mini, .rs, .rust |
| `select_arms_v1.hpp` | atto-source.forge, .llvm (C++ compiler) |
| `SelectArmsV1.java` | atto-source.java, .graal |
| `SelectArmsV1.cs` | atto-source.net |
| `select-arms-v1.mjs` | atto-source.js |

Every port returns the same bytes for the same program: the lowered source, or
one `E_SELECT_ARMS_<KIND>: message at line:column`. Change all five together.
The compilers keep copies, because they build without this repository.

The pass works out every winner while compiling. That is only sound because the
program is closed: one `main`, local channels, writes that always happen, and
loops whose path it can work out from the program itself. It is
not a channel runtime, and it refuses anything whose winner depends on timing.

## Checks

```sh
node corpus.mjs                                  # recorded corpus is current
node check-ports.mjs 1 5000                      # all five ports agree
node check-live.mjs PATH/TO/atto-source.js 1     # same answers as live channels
node check-loops.mjs PATH/TO/atto-source.js 1    # loops match a separate simulator
node check-corpus.mjs COMMAND [ARGS...]          # one compiler, file path appended
node sync.mjs ROOT [--check]                     # copy to the compilers, or verify
node check-copies.mjs                            # verify what the compilers published
node check-guide.mjs --js PATH/TO/atto-source.js # the programs in GUIDE.md
```

`corpus.txt` is generated from `corpus.mjs`. Its results are written by hand from
the contract. Use `node corpus.mjs --update` after adding a case, then `sync.mjs`.

`copies.mjs` lists which compiler keeps which file. `check-copies.mjs` compares
those copies on each compiler's main branch with the files here. CI runs it daily
and fails if one differs or is missing. On a pull request it only warns, because a
change here always reaches the compilers later.

CI also runs `check-ports.mjs` daily on 50,000 programs with a new seed. The seed
is on the first line of the output; pass it back to repeat a failure.

`check-live.mjs` is the independent check. It runs random programs on
atto-source.js's `--live-select-v1` runtime, which registers real waits and
commits at the write, and compares the answers.

The live runtime has no loops. `check-loops.mjs` covers them with its own model of
queues, arm limits and turns, and runs every accepted program on atto-source.js.

The command given to `check-corpus.mjs` prints what `main` returned and exits 0.
For a fault or a rejection it exits nonzero with the diagnostic on stderr.
