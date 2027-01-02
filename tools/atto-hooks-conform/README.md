# atto-hooks-conform

This tool checks a compiler's instrumentation outputs against [`atto.tool-hooks.v1`](../../docs/TOOL_HOOKS_V1.md), the hook ABI that every `atto-source.*` backend implements for AttoIndex, AttoCoverage, AttoProfiler, AttoDebugger and AttoTracer.

```sh
cargo run --release -- capabilities caps.json            # validate `attoc --instrument-capabilities`
cargo run --release -- inventory unit.facts.jsonl        # site inventory: key grammar and uniqueness
cargo run --release -- map tool.map.json unit.facts.jsonl  # L2: every keyed probe exists at the same position
cargo run --release -- ids src/pay.atto charge/2 stmt charge/2/site/1   # derived function_id / probe_id
cargo run --release -- compare ROOT --only FOLDER cranelift=PATH llvm=PATH net=PATH   # the same programs through each compiler
```

`compare` gives every `.atto` file of a folder to each compiler. It asks for the index as atto-index does (`--check SOURCE --index FILE --index-unit UNIT`), and for coverage, profiler and debugger maps with the commands that the manifest of the compiler names. It fails when

- a map names a statement or condition that the index of the same compiler does not have at the same line and column;
- an index or a map differs from that of the first compiler;
- a compiler fails without an `E_…_UNSUPPORTED` code, or shares no program with the first one.

A source that a compiler refuses is counted under `refused`, and fails only with `--all`. Nothing is executed, so hit counts are reported as `NOT_EXECUTED`. Function types, positions and keys are compared; `gaps` and the numbers of guards are not.

Exit codes: 0 conformant, 1 nonconformant, 2 usage or IO error.

The tool checks L1 and L2 mechanically. L3 (I2 byte-identity and I3 semantic differential on the shared corpus) needs executed run receipts, and the report always says `NOT_EXECUTED` until they are supplied.

The fixtures are real `atto-source.rs` output. `pay-guardkeys.*` reaches L2. `pay.*` stays L1, because its branch probes use `fn/coverage/N` keys that are not in the compiler's own inventory.
