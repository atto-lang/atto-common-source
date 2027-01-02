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
| actor spawn and send / boundary / error / cleanup | the statement site key at which it occurs |
| actor receive / exit / restart | `<Actor>.receive/1`, the function that takes the mail |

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
| `actor.send` | statement | R | O | R | R | R | – | message_send |
| `actor.receive` | function | R | O | R | R | R | – | message_receive |
| `actor.exit` / `actor.restart` | function | – | – | O | R | O | – | supervisor |
| `task.suspend` / `task.resume` | statement | O | O | R | R | R | – | suspend, resume |
| `error.throw` / `error.raise` | statement | R | R | – | R | O | – | error |
| `error.catch` / `error.recover` | guard or statement | O | R | – | R | O | – | error |
| `cleanup.defer` / `cleanup.finally` | statement | O | R | – | O | – | – | – |
| `boundary.*` (http, tcp, file, db) | statement | – | – | R | O | R | 10–43 | http_in, http_out |

`actor.receive` is the start of a turn, before the first statement of `receive` runs, so its site is that function. An actor also ends and restarts between statements. What a failed turn did wrong has a statement: that is `error.*` or `fn.exit.*`.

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

**Counting calls.** Every compiler that lowers `fn.enter` and `fn.exit.*` for the profiler follows these rules, so that the counts of one program can be compared between compilers:

- Each function, class method, actor hook, actor member and waiting function has three counters: entered, returned (`fn.exit.normal`) and failed (`fn.exit.throw`, `fn.exit.raise`, `fn.exit.panic`). A lambda and the body of a `task` have no counters; the functions that they call do.
- A call is entered where its body starts, not where the call is written. A call whose arguments fail is not entered.
- A cancelled call, or one that has not ended when the program stops, neither returned nor failed. So `returned + failed <= entered`, with equality when every call has ended.
- A snapshot can be taken while threads run. It reads both ends of a function before its entries.
- Rows of a CALL_COUNTS_V1 frame are numbered from 1, in the order of the map.

A compiler whose counts can still differ for some programs says so in its own document: atto-source.cranelift in `docs/profile-object-v1.md`, atto-source.net in `docs/call-counts-v1.md`.

Every per-tool **map** binds the dense probe ordinals of one artifact to canonical keys. It carries the shared **build identity**: source tree digest, artifact digest, compiler digest, configuration digest, and, when produced with an index, the AttoIndex static manifest digest.

A program may have several files. Then:

- **Sites:** the site of a function names the file that declares it, `src/lib/util.atto::clamp/1`, also when another file imports it. Two files may have a function with the same key after the `::`. The probes are numbered in the order of the whole canonical key, compared byte by byte.
- **Files:** a file is named by its path below the folder of the project. The compiler finds that folder from the name given to the root file. If the root file is not where its name says, the compiler refuses an import of another file with `E_COVERAGE_DEPENDENCY_UNVERIFIED` and does not invent a name.
- **Shared library:** its files have no sites. They belong to the compiler, whose digest the map has.
- **Source tree digest:** for one file, the SHA-256 of the file. For more files, the SHA-256 of what `sha256sum` prints for them, sorted by name: `<digest>  <name>` and a newline for each.
- **Index:** a compiler that builds a program does not know the manifest digest of an index. `atto-index bind-map MAP NEW_MAP` adds it later. It refuses the map unless the index has every file of the program with the text in the map's source tree digest, read by the same compiler.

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

`atto-hooks-conform` checks L1 and L2 mechanically. Its `compare` command runs the same programs through several compilers, checks each map against the index of the same compiler, and compares every index and map with those of the first. L3 needs executed evidence (a corpus run) and is reported as `NOT_EXECUTED` until supplied.

### Backend status (2027-01-02)

Levels come from each backend's real `--instrument-capabilities` output, checked by `atto-hooks-conform capabilities`. Fixtures are in `tools/atto-hooks-conform/tests/fixtures/`.

| backend | index | coverage | profiler | debugger | tracer | notes |
| --- | --- | --- | --- | --- | --- | --- |
| atto-source.rs | aot L2 | aot L2 | L0 | L0 | L0 | Merged in #897. Coverage instruments synchronous and actor programs, including throw/raise/trap/catch/defer/recover/finally. Each actor instance has its own counters, which the host adds up. Programs with generators, tasks or a specialized emitter (such as list patterns and collection layouts) are refused with E_COVERAGE_UNSUPPORTED. |
| atto-source.cranelift | aot L1 | aot L1 | aot L1 | aot_dormant L1 | L0 | Index of closed int/bool programs (`--index-facts-v1`): declarations and calls, no positions. Index of one-file nominal programs in #1258 (`--index-nominal-facts-v1`): functions, parameters, guards, resolved calls and statement sites with the keys and positions of rs, and since #1412, #1416, #1464 and #1472 also built-in calls, constants, functions as values, tasks, the calls of suspending functions and generic declarations; since #1264 also actor members, spawns and sends. Since #1303, `atto-index update` can use this compiler (`--check SOURCE --index FILE`), since #1378 also locals, references and value flows, and since #1352 also for sources with imports, modules or no `main`; where a statement has no counter yet, the file gives functions and calls without statements. Counters are compiled into the native object. Coverage of closed int/bool programs in #1206 (`emit-coverage-object-v1`): the keys of rs, but positions are unknown (0:0). Coverage of one-file nominal programs in #1239 (`emit-coverage-nominal-object-v1`): the keys and positions of rs, for classes, enums, options, text, arrays, loops and match, since #1273 inside actors, since #1421 with `try`, `catch` and `finally`, since #1464 in tasks, whose statements belong to the function that starts them, and since #1472 with generic declarations. Such a declaration is one function with the key that is written (`pick/3`), and the hits of its copies are added up; rs names each copy. Since #1491 and #1495 also with channels, `select`, lambdas and `match` inside an expression. The profiler counts calls, normal exits and failing exits of nominal programs (`emit-profile-nominal-object-v1`, #1248), since #1535 also inside actors, tasks and waiting functions, without telling a throw from a checked failure. No cleanup, allocation or boundary hooks. Debugger: runtime actor events; `emit-debug-nominal-object-v1` makes spawns, sends (#1300), failures (#1335), caught failures (#1433) and waits (#1445) name their statement, see below; it takes programs of one file. Since #1538 coverage and call counts also take programs of several files, modules, streams and `rt cooperate`, and coverage takes HTTP actors. `recover` is refused with E_COVERAGE_UNSUPPORTED. |
| atto-source.java | aot L1 | aot L1, jit L1 (evaluator) | L0 | L0 | L0 | Index merged in #3937, evaluator coverage in #3956, AOT coverage in #4115: counters compiled into the class files of `StaticNominalAotCli`, with the sites and counts of the evaluator. The two are separate profiles and their runs are never merged. Exact keys but no positions (`precision: none`, coverage sites at 0:0); top-level non-actor `fnc` only. Coverage counts function entry, statements, branch arms and the missing else. Both profiles refuse programs with throw, catch, defer, actors, classes, lambdas or calls it cannot resolve with E_COVERAGE_UNSUPPORTED. |
| atto-source.llvm, `atto-llvm` | aot L1 | aot L1 | aot L1 | aot_dormant L1 | L0 | The compiler of nominal programs. It has the front end of atto-source.cranelift, and for the same source the same index, maps and site keys (#3110, #3116): index with `--check SOURCE --index FILE`, coverage with `--emit-coverage-nominal-object-v1`, call counts with `--emit-profile-nominal-object-v1`. Since #3126 that includes channels, `select`, lambdas and `match` inside an expression. Debugger: runtime actor events; `--emit-debug-nominal-object-v1` makes spawns, sends (#2843), failures (#2899), caught failures and waits name their statement, see below. Coverage also refuses imports, modules and `recover` with E_COVERAGE_UNSUPPORTED. |
| atto-source.llvm, `oreslang-llvmc` | aot L1 | aot L1 | L0 | L0 | L0 | Index in #2507: closed root scalar callables only, position-free function and call keys, no statement sites or guards. Coverage in #2682: counters compiled into the host IR (`--coverage-ir-v1`), with the keys and positions of rs. One source of plain functions, including loops, strings and arrays. No error or cleanup hooks. Classes, actors, modules, imports, defer, throw, match and `if` expressions are refused with E_COVERAGE_UNSUPPORTED. |
| atto-source.net | aot L1 | aot L1 | aot L1 | L0 | L0 | Index of nominal programs in #1616 (`--check SOURCE --index FILE`): functions and actor members, parameters, locals, references, value flows, guards, statement sites, and calls, spawns and sends, also for sources with imports, modules or no `main`. Since #1626 conditions and statements are at the line and column where its coverage map and Cranelift have them. It lists some records that Cranelift does not, such as constants in conditions. Of a generic declaration one instance is listed. The position-free index of the closed scalar profile (#1272, `--index-facts-v1`) stays. Coverage of one-file nominal programs in #1634 (`emit-coverage-nominal-csharp-v1`): classes, actors, enums, `match`, errors, cleanup, lambdas and tasks, with the keys and positions of Cranelift, checked under NativeAOT. Since #1643 coverage and call counts also take modules and programs of several files. An event-sourced actor in an imported file and a generic declaration that is never used are refused with E_COVERAGE_UNSUPPORTED. Call counts in #1635 (`emit-profile-nominal-csharp-v1`), also inside actors and tasks: calls, normal exits and failing exits, without telling a throw from a checked failure. The program writes the counts when it exits, and `atto-profiler report-calls` reads them. Coverage of the closed scalar profile (#1361, `compile-coverage-v1`) stays. |

**Actor events of the native runtime.** General actors of atto-source.llvm and atto-source.cranelift run on one shared runtime, which can record spawns, sends, receives, failures, restarts and ends, since recording v4 also where a program goes on after a failure (atto-source.llvm#3018), and since v5 where an actor or `main` starts to wait and goes on (atto-source.llvm#3035). The first version is atto-source.llvm#2785 (its `docs/ACTOR_EVENTS_V1.md`). Each actor has a buffer of 256 events, and drops are counted. `atto-debugger actors` and `actor-timeline` read the file (atto-debugger.rs#30). Built without the option, the runtime object is byte-identical (I2). The file names each code image by the digest of its file (atto-source.llvm#2812), and in a program compiled for debugging each spawn and send names its statement, and each failure of an actor its statement and reason (recording v3, atto-source.llvm#2890), and so does a failure of `main` (atto-source.llvm#2961): `emit-debug-nominal-object-v1` of atto-source.cranelift, `--emit-debug-nominal-object-v1` of `atto-llvm`. Both give the same statements the same keys. `atto-debugger actor-capture` (atto-debugger.rs#32) checks the recording, the build receipt, the map and an AttoIndex against each other, and writes `atto-debug-event-v1`. Since atto-debugger.rs#40, receives, restarts and ends name the `receive` function there. It also reads recordings of programs with hot upgrades (atto-debugger.rs#44), with the map of each loaded image. Debug objects of both compilers name the statements of caught failures and waits. Waits of a task are not recorded, and when an awaited task fails, the failure names the `await`. That is L1. L2 also needs `recover` and cleanup hooks.

A level belongs to one execution profile. Atto requires full guest AOT, so a level reached only in an evaluator or JIT does not qualify the backend's AOT output. Java therefore lists its two coverage profiles separately: the evaluator looks up each statement's site as it runs (#3956), and the direct compiler puts the counters in the class files (#4115). Java and rs give the same program the same site keys, but counts can differ where the languages do: Java stops early in `,` and `|` conditions, and its recursion limit is higher. Keys must be scoped per code unit, so a hot-upgraded actor attributes to its new unit.
