# atto-hooks-conform

This tool checks a compiler's instrumentation outputs against [`atto.tool-hooks.v1`](../../docs/TOOL_HOOKS_V1.md), the hook ABI that every `atto-source.*` backend implements for AttoIndex, AttoCoverage, AttoProfiler, AttoDebugger and AttoTracer.

```sh
cargo run --release -- capabilities caps.json            # validate `attoc --instrument-capabilities`
cargo run --release -- inventory unit.facts.jsonl        # site inventory: key grammar and uniqueness
cargo run --release -- map tool.map.json unit.facts.jsonl  # L2: every keyed probe exists at the same position
cargo run --release -- ids src/pay.atto charge/2 stmt charge/2/site/1   # derived function_id / probe_id
```

Exit codes: 0 conformant, 1 nonconformant, 2 usage or IO error.

The tool checks L1 and L2 mechanically. L3 (I2 byte-identity and I3 semantic differential on the shared corpus) needs executed run receipts, and the report always says `NOT_EXECUTED` until they are supplied.

The fixtures are real `atto-source.rs` output. `pay-guardkeys.*` reaches L2. `pay.*` stays L1, because its branch probes use `fn/coverage/N` keys that are not in the compiler's own inventory.
