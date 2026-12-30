. A body the compiler synthesized (such as a lifted lambda) has a name starting with `$`, for example `$lambda_0/2`, which no source name can use# Atto tool hooks v1: what every compiler must instrument

**Status:** normative contract (v1). It doesn't certify any backend; each backend declares its support in a capability manifest, and the checker validates its real outputs.
**Machine-readable authority:** [`contracts/v1/tool-hooks-v1.json`](../contracts/v1/tool-hooks-v1.json).
**Checker:** [`tools/atto-hooks-conform`](../tools/atto-hooks-conform) (Rust).

Every `atto-source.*` compiler (rs/wasm, java/graal, llvm, forge, cranelift, net, js, hdl, realtime, atto) generates the same **hook points**. A compiler may generate them at compile time (AOT), at run time (JIT), or both. Five host tools consume them through one identity scheme:

| Tool | Repository | Consumes |
| --- | --- | --- |
| AttoIndex | atto-index.rs | the site inventory (static facts) |
| AttoCoverage | atto-coverage.rs | counters per hook site |
| AttoProfiler | atto-profiler.rs | call counts, span and allocation records |
| AttoDebugger | atto-debugger.rs | actor/lifecycle/error event records |
| AttoTracer | atto-tracer.rs, `std/trace` | spans at function and boundary hooks |

This contract *unifies* the earlier, overlapping proposals instead of replacing them. Each keeps its own payload format; this document fixes **which hooks exist, how a hook site is named, and how a compiler may lower it**:

| Existing contract | Relationship |
| --- | --- |
| AttoIndex `docs/FACTS_V1.md` (checked-body site keys) | **Canonical site identity** (§2) |
| `contracts/v1/native-auto-instrumentation-v1.json` | Its numeric hook ids map onto the catalogue (§3); its build modes map onto §4 |
| `contracts/runtime/v1/instrumentation-v1.json` | Its hashed `function_id`/`probe_id` are **derived** from canonical keys (§2.3); OFF/ON/DEEP map onto §4 |
| `contracts/perf-probes-aot-v1.json`, `PERF_PROBE_COUNTER_V1.md` | Profiler counter semantics for `fn.enter` and boundary probes |
| atto-profiler.rs `docs/ABI_V1.md` | Profiler record payload (64-byte fixed record) |
| atto-debugger.rs `docs/EVENT_V1.md` | Debugger event payload |
| atto-coverage.rs map v1 | Coverage map payload |
| `docs/INSTRUMENTATION_API_V1.md` (#121) | Guest-facing `std/trace` API built on top of these hooks |

## 1. Terms

- **Hook point:** a program point where a tool may observe execution: function entry or exit, a statement, a branch arm, a call, an allocation, an actor message, suspension, an error, or cleanup.
- **Site:** one hook point in one checked function body. It is identified by a **site key** (§2).
- **Site inventory:** the complete list of sites a compiler can instrument in one unit. Every lowering mode instruments a subset of the **same** inventory.
- **Lowering:** the code a compiler generates at a site for one tool: a counter increment, a record write, an event write, or a span begin/end.

## 2. Site identity (canonical)

### 2.1 Keys

Keys are the AttoIndex facts-v1 keys. The compiler issues them from its own checked-body enumeration, never from text positions:

| Hook class | Site key (unit-local; the store prefixes `<unit>::`) |
| --- | --- |
| function | `<qname>/<arity>`; overloaded bodies use the compiler's overload-aware checked key |
| statement | `<fn>/site/<n>`, the n-th checked statement of the body, in check order |
| guard / branch arm | `<fn>/g<n>`, the n-th guard (if/elif/else arm, loop, for-in, match subject) |
| call | `<fn>/site/<n>` of the statement containing the call, plus the callee key |
| actor / boundary / error / cleanup | the statement site key at which it occurs |

A hook with **no static entity**, such as the implicit empty `else` or a cleanup or catch event, uses a **synthetic** form. It is always reported as `unmapped` and never matched to the inventory. Two spellings are valid:

- the event form `<unit>::<fn>/coverage/<n>` (preferred): `n` is the per-body hook-event ordinal, counted in check order;
- the positional form `<unit>::<fn>@<line>:<col>#<kind>[.<detail>]`.

### 2.2 Enumeration rule

The statement and guard ordinals are counted **for every checked statement and guard, whether or not any tool is enabled**. A backend therefore assigns the same keys in an indexed build, a coverage build, a profiling build and a JIT session over the same source and compiler version. This is invariant I1 in §6.

### 2.3 Derived ids (compatibility)

`function_id` and `probe_id` from `runtime/v1/instrumentation-v1.json` are computed **from canonical keys**:

```
function_id = hex(sha256("atto-function-v1\0" + unit + "\0" + function_key))[0..32]
probe_id    = hex(sha256("atto-probe-v1\0" + function_id + "\0" + hook + "\0" + site_key))[0..32]
```

Numeric probe ids (`perf-probes-aot-v1`, native-auto hook ids) name **hook kinds**, not sites; a record carries both the hook kind id and the site ordinal of its map (§5).

## 3. Hook catalogue

`R` = required for a backend to claim that tool at conformance level L2 (§7); `O` = optional.

| Hook | Site | Index | Coverage | Profiler | Debugger | Tracer | native-auto id | runtime/v1 kind |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `fn.enter` | function | R | R | R | O | R | 1 | function_entry |
| `fn.exit.normal` | function | – | O | R | O | R | 2 | function_exit |
| `fn.exit.throw` / `.raise` / `.panic` / `.cancel` | function | – | O | R | R | R | 2 | function_exit, error, cancel |
| `stmt` | statement | R | R | – | O | – | – | – |
| `branch.arm` | guard | R | R | – | O | – | – | – |
| `branch.else_implicit` | positional | – | R | – | – | – | – | – |
| `call` | call | R | – | O | O | O | – | – |
| `alloc` / `free` | statement | O | – | R | O | – | – | – |
| `actor.spawn` | statement | R | O | O | R | O | – | supervisor |
| `actor.send` / `actor.receive` | statement | R | O | R | R | R | – | message_send, message_receive |
| `actor.exit` / `actor.restart` | function | – | – | O | R | O | – | supervisor |
| `task.suspend` / `task.resume` | statement | O | O | R | R | R | – | suspend, resume |
| `error.throw` / `error.raise` | statement | R | R | – | R | O | – | error |
| `error.catch` / `error.recover` | guard or statement | O | R | – | R | O | – | error |
| `cleanup.defer` / `cleanup.finally` | statement | O | R | – | O | – | – | – |
| `boundary.*` (http, tcp, file, db) | statement | – | – | R | O | R | 10–43 | http_in, http_out |

AttoIndex consumes hooks **statically**: an `R` in the Index column means the site must appear in the emitted facts. A backend that cannot generate a hook reports it as `unsupported` in its capability manifest. It must not emit an approximation.

## 4. Lowering modes (AOT, JIT, or both)

| Mode | When the hook code exists | When it runs | Typical tools |
| --- | --- | --- | --- |
| `none` | never | never | none |
| `aot` (active) | compiled into the artifact | every execution | coverage counters, index facts |
| `aot_dormant` | compiled in, behind a runtime enable mask | only while enabled | profiler, debugger, tracer in sealed AOT |
| `jit` | inserted at run time at inventory sites | while enabled | profiler, debugger, tracer on JIT-capable runtimes |

Mapping: native-auto `none`/`boundaries`/`functions` are **AOT build scopes** (which hooks are compiled in). runtime/v1 `OFF`/`ON` are `aot_dormant` disabled/enabled. runtime/v1 `DEEP` is `jit`, or validated instrumented AOT variants.

Rules:

1. **Same identities.** A `jit` lowering instruments only sites present in the compiler-emitted site inventory, using the same keys. It never invents sites or derives identity from machine addresses.
2. **Same semantics.** For a given tool, the observable record for a hook execution is identical in `aot`, `aot_dormant` (enabled) and `jit`. Only *when* code exists differs.
3. **Sealed AOT never needs a JIT.** Every tool a sealed-AOT profile supports must be available through `aot` or `aot_dormant`. `jit` is an optional extra, never a fallback.
4. **Build flag.** `--instrument=<tool>[,<tool>...]` with tools `index`, `coverage`, `profiler`, `debugger`, `tracer`, plus an optional `--instrument-mode=<tool>:<mode>`. Existing spellings (`--index`, `--coverage=full`) remain valid aliases.

## 5. Per-tool lowering minimums

| Tool | Minimum lowering at a hook execution | Payload contract |
| --- | --- | --- |
| Index | none at run time; emit the site in the facts | AttoIndex FACTS_V1 |
| Coverage | saturating counter: `c = c < u32::MAX ? c + 1 : c`, one per (site, hook) | atto-coverage map v1; counters exported densely by map ordinal |
| Profiler | `fn.enter` call counter (PERF_PROBE_COUNTER_V1 semantics); optional 64-byte records for spans and alloc/free | atto-profiler `docs/ABI_V1.md`, `CALL_COUNTS_V1.md` |
| Debugger | fixed-size event record into a bounded per-actor buffer; drops counted | atto-debugger `docs/EVENT_V1.md` |
| Tracer | span begin/end pairs at `fn.*` and `boundary.*`, with actor-envelope context | `docs/INSTRUMENTATION_API_V1.md` |

Every per-tool **map** binds the dense probe ordinals of one artifact to canonical keys. It carries the shared **build identity**: source tree digest, artifact digest, compiler digest, configuration digest, and, when produced with an index, the AttoIndex static manifest digest.

## 6. Invariants (all modes, all backends)

- **I1 Identity:** site keys are stable across tools, modes and runs for the same source, compiler and configuration (§2.2).
- **I2 Erasure:** with `--instrument` absent, the artifact is **byte-identical** to an uninstrumented build.
- **I3 Semantics:** enabling any tool changes no return value, output, exception, mailbox order, actor isolation, cancellation or authorization.
- **I4 Disabled path:** a dormant or disabled hook performs no clock read, allocation, lock or I/O, and evaluates no guest expression.
- **I5 Bounded:** enabled hooks write only to preallocated, bounded storage. On full storage they drop and count, never block.
- **I6 Purity exemption:** tool-owned state (counters, buffers) is not observable program state. It must not make a `pure` callable impure.
- **I7 No new identities at run time:** `jit` uses the inventory (rule 4.1).
- **I8 Fail closed:** an unsupported hook or tool is declared `unsupported`. It is never approximated or silently omitted.

## 7. Capability manifest and conformance levels

Each compiler prints its manifest with `attoc --instrument-capabilities` (schema `atto.tool-hooks.capabilities.v1`; see the JSON contract):

```json
{
  "schema": "atto.tool-hooks.capabilities.v1",
  "backend": "atto-source.rs",
  "compiler_version": "0.2.0",
  "contract": "atto.tool-hooks.v1",
  "tools": {
    "index":    {"modes": ["aot"], "level": "L2"},
    "coverage": {"modes": ["aot"], "level": "L1"},
    "profiler": {"modes": [], "level": "L0"}
  },
  "hooks": {"fn.enter": "supported", "stmt": "supported", "branch.else_implicit": "supported",
            "alloc": "unsupported"}
}
```

A hook's value is either one status (`supported`, `unsupported` or `partial`) that applies to every tool, or a per-tool map of statuses, looked up by tool name and then `"*"`. A hook that is absent, or has no entry for the tool, counts as `unsupported` (I8). Use the map when one compiler path emits the hook for one tool but not another. For example, the rs backend indexes `throw` sites but refuses throwing programs under coverage:

```json
"error.throw": {"index": "supported", "coverage": "unsupported", "*": "unsupported"}
```

L2 for a tool counts only hooks whose status for that tool is `supported`.

| Level | Meaning | Evidence the checker requires |
| --- | --- | --- |
| L0 | tool not supported | `modes: []` |
| L1 | artifacts well-formed | the manifest validates; maps and facts parse; keys are well-formed |
| L2 | identities exact | every keyed map site exists in the same-compilation inventory at the same position; every `R` hook for the tool is `supported` |
| L3 | semantics verified | I2 byte-identity and I3 differential executed on the shared corpus; a run receipt is attached |

`atto-hooks-conform` checks L1 and L2 mechanically. L3 needs executed evidence (a corpus run) and is reported as `NOT_EXECUTED` until supplied.

### Backend status (2026-12-26)

Levels come from each backend's real `--instrument-capabilities` output, checked by `atto-hooks-conform capabilities`. Fixtures are in `tools/atto-hooks-conform/tests/fixtures/`.

| backend | index | coverage | profiler | debugger | tracer | notes |
| --- | --- | --- | --- | --- | --- | --- |
| atto-source.rs | aot L2 | aot L2 | L0 | L0 | L0 | Manifest on #897 (open draft, based on the main repair #2295). Coverage instruments synchronous and actor programs, including throw/raise/trap/catch/defer/recover/finally. Each actor instance has its own counters, which the host adds up. Programs with generators or tasks are refused with E_COVERAGE_UNSUPPORTED. |
| atto-source.java | aot L1 | L0 | L0 | L0 | L0 | Merged #3937. Exact keys but position-free facts (`precision: none`); top-level non-actor `fnc` only. |
| atto-source.llvm | aot L1 | L0 | L0 | L0 | L0 | Merged #2507. Closed root scalar callables only. Position-free function and call keys; no statement sites or guards. |
| atto-source.net | aot L1 | L0 | L0 | L0 | L0 | Merged #1272. Closed scalar profile only. Position-free function and call keys; no statement sites or guards. |

No backend emits `jit` hooks yet. For Java, a Truffle instrument keyed by the same site keys is the expected route. Keys must be scoped per code unit, so a hot-upgraded actor attributes to its new unit.
