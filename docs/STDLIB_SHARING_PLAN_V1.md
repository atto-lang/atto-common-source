# Shared core, alloc and std source: plan v1

**Status:** maintainer direction (2026-12-11). This plan puts most library
source in one place and keeps compiler-specific code in each compiler.
**Supersedes:** earlier statements in this repository that production
`core`, `alloc` and `std` implementations are "independently maintained in
each `atto-source.*` backend", including the 2026-11-26 "Integration ownership
clarification" in [CANONICAL_ATTO_STDLIB.md](CANONICAL_ATTO_STDLIB.md).
**Normative basis:** [atto-spec core-alloc-std-libraries-v1 §5 "Shared source and
target variants"](https://github.com/atto-lang/atto-spec/blob/main/language/core-alloc-std-libraries-v1.md).
That section already allows portable units to be maintained once here, with
each compiler pinning commit and hashes. No spec change is needed.
**Mechanics:** [SHARED_STDLIB.md](SHARED_STDLIB.md) and `tools/atto-stdlib`.

## 1. Goal

For every `atto-source.*` compiler, **50–80% of the code in its `core`,
`alloc` and `std` libraries should come from `atto-common-source/stdlib`**,
pinned byte-for-byte. The remaining 20–50% is code that is specific to that
compiler. The metric is `atto-stdlib ratio` (§6). 50% is the floor. 80% is
not a ceiling to fight against: a backend can go higher. It is roughly where
legitimate backend-specific code (§3.2) starts to dominate what is left, so
contorting code to share past that point is not a goal.

### Where each compiler stands (2027-01-02)

Measured with `atto-stdlib ratio` on each compiler's `main`. Test programs are
left out of the count.

| Compiler | Shared | Files pinned |
| --- | ---: | ---: |
| cranelift | 99% | 200 |
| wasm | 96% | 57 |
| rs | 96% | 195 |
| net | 95% | 197 |
| llvm | 94% | 189 |
| forge | 94% | 54 |
| js | 93% | 45 |
| hdl | 91% | 36 |
| java | 88% | 196 |
| graal | 88% | 195 |

The shares of wasm, forge, js and hdl are from 2027-01-01.

Every compiler is above the 80% goal, and CI refuses a change that lowers a
compiler's share (`compare_base`, §6). The largest parts that are still local:

| What | Where | What it needs |
| --- | --- | --- |
| `telemetry` (the rest) | .NET | the rules are in `core/policy/telemetry`, and finished spans, the trace header and the OTLP JSON in `alloc/spans` and `std/otlp`; a source check still reads the local copy. Java and Graal use the shared files since 2027-01-02, and keep only the `span` object that their compiler knows |
| `testing`, `actor_event_sourcing`, `log`, `compute`, `tensor`, `actor_persistence` | Java, Graal | review, then move the portable part; `std/log` and `std/log_buffer` already replace most of `log` |
| `path` | .NET | the same functions are in `alloc/path_lexical`, and no program can import the local file; move its source checks, then delete it |
| `slice`, `collections`, `arena`, `cell` | LLVM | its copies have other function names, and tests use them |
| `quic`, `websocket`, `compute`, `aligned` | Rust | review against the shared files |
| `sharded_counter` | Cranelift | review, then move it here |
| `option`, `result` | all but Java and Graal | generic enums with methods on every compiler |

### A pinned file is not always a usable file

The share says where a file comes from. It does not say that the compiler can run it.
For that, every file but one has a small guest program, and nine whole programs import several
files at once. `atto-guests table` prints the recorded results for each file. On
2027-01-02, out of 251:

| Compiler | Pass |
| --- | ---: |
| cranelift | 250 |
| net | 249 |
| java | 246 |
| graal | 245 |
| llvm (nominal) | 239 |
| rs (`attoc`) | 123 |

The nominal compiler in atto-source.rs was last recorded on an older set of guests: 183
of 194.

What is still refused on the first four:

| File | Where | What it needs |
| --- | --- | --- |
| `core/measure` | Java, Graal, .NET | units of measure (`dimension`); Cranelift has them only in programs without classes |
| `std/http` | all | a web client in every host; on Cranelift it works only in a TenantVM |
| `alloc/box`, `alloc/policy/vec` | Java, Graal | a type parameter that is known to be copyable (`T: Copy`), for `copy!` and `get_copy` |
| `members/arrays_of_objects` | Java, Graal | `map`, `filter` and `reduce` on an array of objects |
| `std/distributed/transaction` | Graal | the host operation that Java already has |

LLVM does not pin `std/async_io`, `std/future`, `std/observable`, `std/stream`, `std/stream_io` and
`std/timer` yet, and Rust not `std/async_io` and `std/stream_io`. Both wait for a newer copy of
Cranelift's front end. Rust also lacks the host operation of `std/distributed/transaction`.

These runs use the text of this repository. `atto-guests run --library built-in` imports
each file from the library inside the compiler instead, as a user's program does. When a
compiler pins a new file, its guest must also pass that way.

## 2. Layers, as in Rust

Atto follows Rust's `core` / `alloc` / `std` split so that library code can run
without an operating system.

| Layer | May use | May import | Runs on |
| --- | --- | --- | --- |
| `core` | nothing: no heap, OS, scheduler or host | `core` | bare metal, `wasm32-unknown-unknown`, HDL, every hosted target |
| `alloc` | `core` plus an explicit allocator provider | `core`, `alloc` | any target that names an allocator; still no OS |
| `std` | a hosted runtime (files, clocks, network, processes) | `core`, `alloc`, `std` | hosted targets only |
| `actor` | an actor runtime plus an allocator; no OS | `core`, `alloc`, `actor` | any target with an actor runtime |

Rules for shared source:

1. **Put each unit in the lowest layer it qualifies for.** A pure validation
   policy belongs in `core` even if today's callers are hosted. Code moves up a
   layer only for a real dependency (heap, then OS).
2. The actor platform (`spawn`, `actor`, `supervisor`, mailboxes) is **not**
   part of `core`, `alloc` or `std`. It lives in `stdlib/actor/`, which none of
   the three may import. `src/library-layers.mjs` enforces this. See §8,
   decision D1.
3. Every `.atto` file under `stdlib/` is registered in
   `contracts/library-layers-v1.json` with its layer, imports and capabilities.
   `node src/library-layers.mjs .` fails closed on an unregistered file, an
   upward import, a cycle, a host or actor construct in the wrong layer, or an
   undeclared allocation. This check is structural only. It is not proof that
   any compiler builds the unit.
4. A guest run with `--no-host` is the executed form of that check: the program
   fails when it wants anything from outside. On 2027-01-01 every `core`, `alloc`
   and `actor` guest that the WebAssembly compiler accepts passed, 140 of 144. 30 of
   38 `std` guests passed too. Some of those files only hold rules, such as the path
   and HTTP policies, and may belong in a lower layer. See
   [the guest contract](../contracts/stdlib-guests-v1/README.md#without-an-operating-system).

Directory layout: `stdlib/<layer>/<unit>.atto`, with one optional domain level
for related units, `stdlib/<layer>/<domain>/<unit>.atto` (`policy/`, `net/`).
The layer always comes first. The source layout does not affect import
selectors. Each compiler's registry assigns those, as the spec requires.

## 3. What is shared and what stays in the compiler

### 3.1 Shared (atto-common-source)

Anything written in Atto whose behavior is defined by the public unit
contract rather than by a compiler:

* algorithms and data-structure logic (strings, collections, formatting,
  conversions, hashing, checked arithmetic);
* policies and admission checks (budgets, bounds, arena lifecycle,
  backpressure, path and fs preflights);
* wire formats and codecs (JSON, Zorde, QUIC, WebSocket, HTTP/3 framing, UDP);
* the public API surface of each unit (signatures and documented results),
  including for units whose bodies are still backend variants.

### 3.2 Backend-local (atto-source.*)

Only these, each visible in the compiler's lock:

| Kind | How it appears | Example |
| --- | --- | --- |
| Compiler primitive bindings and runtime adapters | backend file outside the lock | host clock, stdout, allocator provider, JVM/CLR interop shims |
| Backend-only exports added to a shared module | `extension` (`.atto.inc`) | extra comparisons a backend exposes |
| Temporary variant for a missing language feature | `variant_reason` naming the feature and its tracking issue | LLVM `core/option` over `Option<int>` until generics lower |
| Platform-variant source | normal target selection | `std/path` POSIX vs Windows |

A stamped header comment, formatting, or a claim of "independent ownership"
**is not** a reason for a separate copy. Those were the only differences
between backends for all 42 wave 1 units.

## 4. Audit (2026-12-11)

Scope: `stdlib/` and `library/` `.atto`/`.ores` files on `origin/main` of the
nine compiler repositories. Lines are code lines (non-blank, not a `//`
comment). "Identical" means identical after removing comments and
normalizing whitespace.

| Backend | Code lines | Identical in ≥ 1 other backend | Near-duplicate (≥ 70% line overlap) | Diverged (30–70%) | Unique |
| --- | ---: | ---: | ---: | ---: | ---: |
| cranelift | 3,202 | 3,147 | 55 | 0 | 0 |
| forge | 3,338 | 3,314 | 24 | 0 | 0 |
| hdl | 2,047 | 1,946 | 0 | 20 | 81 |
| java | 10,970 | 3,404 | 1,173 | 758 | 5,635 |
| js | 2,869 | 2,851 | 0 | 0 | 18 |
| llvm | 6,826 | 4,151 | 741 | 613 | 1,321 |
| net | 5,602 | 3,876 | 200 | 188 | 1,338 |
| rs | 3,678 | 2,712 | 528 | 438 | 0 |
| wasm | 3,913 | 3,857 | 56 | 0 | 0 |

Findings:

1. **No compiler consumed this repository.** Before this plan, `atto-common-source/stdlib`
   held about 1,000 code lines and nothing pinned it. Matching files had been
   copied by hand.
2. **The smaller backends were 95–100% copies of each other.** Cranelift, Forge,
   JS and Wasm had almost no backend-specific library code.
3. **About 3,500 code lines were identical in code across 3–9 backends but
   differed in bytes.** The only difference was a first comment line stamped
   with the backend name ("atto-source.cranelift backend-owned …"). Byte
   pinning failed only because of that comment.
4. **Real forks have two causes.** One is drift: `alloc/slab` in Java and LLVM
   share 90% of their lines and differ only in `borrow` annotations and where a
   field is initialized. The other is language-subset gaps: LLVM's
   `core/option` works over `Option<int>`, while .NET's is generic
   `Option<T>`. Drift is fixed by reconciling. A gap is a declared variant
   with an issue, until the feature lands.
5. **Java holds about 5,600 lines of portable code that exists only in Java:**
   `http`, `alloc/set`, `path_lexical`, `alloc/allocator`, `telemetry`, actor
   persistence and event sourcing, `db_pool`, and others. That code is not
   specific to the JVM. Moving it here raises every other backend's library
   as well as Java's ratio.
6. **Several "std" units belong in a lower layer.** Of the units hoisted in
   wave 1, 21 pass the layer guard at a lower layer, 10 of them at `core`
   (for example `quic`, `websocket`, `net/udp`, `crypto`, `crypto_envelope`,
   `fs_api_policy`, `fs_io_policy`, `stream_watermarks`, `compute`). They are
   pure policy or codec logic that could run without an OS.

## 5. Wave 1: units hoisted in this change

These 42 units were identical in code across 3–9 backends. Each has a neutral
header, a layer from the backends' own placement (unlayered files take the
lowest layer the guard admits), and an entry in `library-layers-v1.json`.
Units whose names collide with v1 catalog units but which are different
modules go under `policy/`. Total: 3,494 code lines.

| Shared source | Backends | Code lines | Already identical in |
| --- | ---: | ---: | --- |
| `stdlib/alloc/box.atto` | 9 | 48 | cranelift, forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/std/env.atto` (first in `alloc`) | 8 | 58 | cranelift, forge, java, js, llvm, net, rs, wasm |
| `stdlib/alloc/perf_trace_buffer.atto` | 6 | 63 | cranelift, forge, js, net, rs, wasm |
| `stdlib/alloc/policy/arena_lifecycle.atto` | 8 | 19 | cranelift, forge, java, js, llvm, net, rs, wasm |
| `stdlib/alloc/policy/vec.atto` | 4 | 63 | cranelift, llvm, rs, wasm |
| `stdlib/alloc/secure.atto` | 3 | 66 | java, llvm, rs |
| `stdlib/alloc/stats.atto` | 3 | 72 | java, llvm, rs |
| `stdlib/alloc/string.atto` | 9 | 176 | cranelift, forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/alloc/task.atto` | 8 | 75 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/alloc/text_convert.atto` | 8 | 40 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/alloc/text_fmt.atto` | 8 | 56 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/core/atomic.atto` | 9 | 24 | cranelift, forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/core/borrow_admission.atto` | 7 | 31 | cranelift, forge, hdl, js, net, rs, wasm |
| `stdlib/core/byte_budget.atto` | 5 | 22 | forge, java, llvm, net, wasm |
| `stdlib/core/convert.atto` | 9 | 37 | cranelift, forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/core/fmt.atto` | 8 | 53 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/core/perf_ids.atto` | 9 | 9 | cranelift, forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/core/policy/arena_limits.atto` | 7 | 22 | cranelift, forge, java, js, llvm, net, wasm |
| `stdlib/core/policy/mem.atto` | 8 | 40 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/core/process_policy.atto` | 8 | 55 | forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/core/ptr.atto` | 8 | 34 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/std/assert.atto` | 6 | 32 | forge, js, llvm, net, rs, wasm |
| `stdlib/std/collections.atto` | 8 | 93 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/std/compute.atto` | 6 | 78 | cranelift, forge, hdl, java, llvm, net |
| `stdlib/std/crypto_envelope.atto` | 3 | 31 | llvm, net, wasm |
| `stdlib/std/crypto.atto` | 3 | 78 | llvm, net, wasm |
| `stdlib/std/fs_api_policy.atto` | 6 | 74 | cranelift, forge, java, js, llvm, wasm |
| `stdlib/std/fs_io_policy.atto` | 6 | 36 | cranelift, forge, java, js, llvm, wasm |
| `stdlib/std/fs_path_policy.atto` | 3 | 71 | java, llvm, wasm |
| `stdlib/std/json.atto` | 8 | 327 | cranelift, forge, java, js, llvm, net, rs, wasm |
| `stdlib/std/metrics.atto` | 8 | 220 | cranelift, forge, java, js, llvm, net, rs, wasm |
| `stdlib/std/net/udp_stream_budget.atto` | 9 | 55 | cranelift, forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/std/net/udp.atto` | 9 | 81 | cranelift, forge, hdl, java, js, llvm, net, rs, wasm |
| `stdlib/std/perf.atto` | 6 | 24 | cranelift, forge, js, net, rs, wasm |
| `stdlib/std/policy/io.atto` | 4 | 269 | java, llvm, net, wasm |
| `stdlib/std/quic.atto` | 6 | 121 | cranelift, forge, hdl, java, llvm, net |
| `stdlib/std/reflect.atto` | 4 | 186 | java, llvm, net, wasm |
| `stdlib/std/stream_watermarks.atto` | 4 | 19 | forge, java, llvm, wasm |
| `stdlib/std/test_assert.atto` | 6 | 44 | forge, js, llvm, net, rs, wasm |
| `stdlib/std/time.atto` | 8 | 195 | cranelift, forge, hdl, js, llvm, net, rs, wasm |
| `stdlib/std/websocket.atto` | 6 | 98 | cranelift, forge, hdl, java, llvm, net |
| `stdlib/std/zorde.atto` | 8 | 299 | cranelift, forge, java, js, llvm, net, rs, wasm |

Also shared already, and now pinnable: `stdlib/std/fs_text_policy.atto` and
`stdlib/std/http_response_policy.atto` (byte-identical in 6 backends).

Not hoisted in wave 1, and why:

* `actor/*` (`guest_edges`, `policy`, `guest_smoke`, `future`,
  `guest_namespace_only`): identical in 8 backends, but the layer is
  undecided (D1).
* `log`, `core/borrow_ranges`: each has two competing variants, held by 4
  backends apiece. Reconcile in wave 2.
* `stdlib/net/{http3_frames,http_policy,quic_varint}` were identical in 5
  backends but outside `stdlib/<layer>/`, so they could not be pinned. They
  moved to `stdlib/std/net/` in wave 2 (below).

### Wave 2, first part

* `stdlib/net/*` moved to `stdlib/std/net/*` with its contracts. Bytes are
  unchanged. Compilers keep their own `stdlib/net/` output paths.
* Hoisted, code-identical in the number of backends shown:
  `core/error` (8), `core/types` (8) and `core/cell` (6).
* The integer-array units `core/{slice,iter,cmp}`, 329 lines, were identical in
  8 backends. `core/slice` is shared since 2026-12-31, when D3 was decided: it has
  the functions of the copies, and the range functions of `cmp` as
  `slice.compare_int` and `slice.is_sorted_int`. `core/iter` is shared since
  2027-01-01. It has the functions of the copies, except `valid_range` and `nth_int`,
  which are `slice.valid_range` and `slice.get_int`, and adds `find_last_if_int` and
  `map_int`. Its functions take a function value, so a compiler without those keeps
  its copy.
* Still local in 7 backends: `alloc/string`. The shared source uses in-class
  methods and explicit `borrow!`; the copies use `pub mtd (Utf8String self)`
  receivers. Adopting it needs a guest run on each compiler.

### Units moved to a lower layer (2026-12-31)

D2 lets a unit move down once its guest proves it. These units use no operating
system and no heap of their own, and their guests pass on Java and Cranelift in the
new place. Code did not change.

| Was | Is now |
| --- | --- |
| `std/{byte_ops,stream_watermarks,zset_weights,quic,websocket}` | `core/` |
| `std/incremental/{count_delta,preflight,single_key_transaction}` | `core/incremental/` |
| `std/net/udp` | `core/net/udp` |
| `std/net/udp_stream_budget`, `std/incremental/zset_int` | `alloc/` |

A compiler that updates its pin changes its imports from `atto.std/quic` to
`atto.core/quic`, and likewise for the others. Guest results of the other
compilers were kept under the new names; `atto-guests table` lists them as out of
date until they run again.

One unit moved the other way on 2027-01-01: `alloc/env` is now `std/env`. It reads the
environment of the process, which only a hosted target has, and the layer guard did
not know the name `env`. It now refuses `env`, `fs`, `stdin`, `stdout` and `stderr`
outside `std`. The compilers already import this unit as `atto.std/env`.

Still in `std` although they need no operating system: `compute` and the three
HTTP/3 units, whose contracts name their paths; `crypto` and `crypto_envelope`,
which atto-spec names; and the `fs_*`, `path_*`, `thread` and `http_*` rules, which
only make sense on a hosted target.

### Wave 3, first part: Java's generic policies

Ten units came from atto-source.java. Comments changed, and the source moved to
canonical syntax (`if ... do`, `set ... <-`, `eq`). Logic changed in one unit:
`std/http_wire` now admits only visible ASCII except `#` in the target, and only
name, address and port characters in `Host`. The units are
`core/{arena_plan,capacity_plan,budget_growth_v2,index_bounds,utf8_width_v1,html_text_width_v1}`,
`alloc/{bounds,dense_index,layout_policy}` and `std/http_wire`. The three
`alloc` units do not allocate; they return `Result<int, String>`, and the
guard does not admit `String` in `core`.

`std/http_wire` replaces `library/ores.std/http_wire.atto`, which left the
`library/` ledger so that this repository holds one copy.

These functions repeat an older `core` function and stay for now:

| Kept | Same meaning as | Why both stay |
| --- | --- | --- |
| `utf8_width_v1.scalar_width`, `.is_octet` | `unicode.utf8_scalar_width`, `byte_bounds.byte_u8_valid` | LLVM, Cranelift and .NET embed `core/utf8_width_v1` and import it by name |
| `capacity_plan.reservation_fits` | `byte_budget.can_fit_bytes`, `reactive.reactive_fits` | .NET guests import it by name, and the LLVM and .NET policy contracts name it |
| `slice.valid_range` | `index_bounds.valid_slice` | the compilers' own copies of `core/slice` have it under this name |
| `index_bounds.valid_slice` | `byte_bounds.byte_range_valid` | element ranges and byte ranges; the stride check in `index_bounds` builds on it |

`tests/shared-policy-units.test.mjs` fails if any of these pairs stops agreeing.
It also runs boundary vectors for all ten units against the source bytes through
a host evaluator. That is source evidence, not proof that a compiler builds them.

`capacity_plan.next_capacity` returns exactly the requested size once the
existing capacity passes half of the limit, while `budget_growth_v2.plan` goes
to the limit. This is Java's original behavior and is kept as is.

Still local to Java, on purpose: policies that mirror one Java host class
(`cpu_budget_policy`, `source_budget_policy`, `cooperation_policy`,
`task_parallel_policy`, `region_policy`, `admission_deadline_policy`,
`http_response_phase_policy`, `actor_result_policy`).

atto-source.java#3941 has since replaced `rt fail` with `throw! new Error`,
so the larger Java sources can move too.

### Wave 4, first part: Java's bounded collections and allocator policies

Eleven units came from atto-source.java:
`alloc/{set,allocator,drop,linked_list,slab,pool,deque,arc,weak,region}` and
`actor/actor_heap`, which is in the actor layer because it names actors.
None of them imports anything. What changed on the way:

- Local updates, imperative branches and borrows use the canonical spellings
  (`set x <- e`, `if c do`, `borrow!`).
- `allocator` keeps its own integer division loop. The language owner said on
  2026-12-31 that `int / int` gives a floating-point value. atto-spec
  still says `int` (decision 2026-12-22).

The units need `define module` or namespaces, classes and mutable receivers.
Several backends do not compile those yet, so only atto-source.java runs these
units today.

Where atto-source.llvm also had a copy, Java's was chosen, because it passes
handles by borrow. LLVM took the shared `slab`, `pool`, `deque`, `arc`, `weak`,
`actor_heap` and `linked_list` on 2027-01-01. Its `region` stays local because its
public functions have other names (`region_quiescent` against `quiescent`).

### Wave 4, second part: one version of the competing copies

`map`, `bitset`, `heap` and `aligned` had a different version in Java and LLVM.
Since 2026-12-31 there is one shared version of each:

- `alloc/map`: a hash map with a fixed capacity. Entries of one bucket form a list,
  and removed entries are reused, so lookups do not slow down after removals.
- `alloc/bitset`: 63 bits per word, so every word is a nonnegative `int`.
- `alloc/heap`: an accounting model of a heap with a limit, not an allocator.
- `core/aligned`: moved to `core`, because it needs no heap.

Java uses all four. LLVM uses `bitset` and `aligned`.

### Wave 5, first part: what Java and Graal still had twice (2027-01-02)

Java and Graal each had their own copy of these files. They need nothing from a
host, so they are shared now, and every compiler can use them:

* `core/policy/`: `admission_deadline_policy`, `cpu_budget_policy`,
  `http_response_phase_policy`, `region_policy`, `task_parallel_policy`.
* `alloc/text` (checks for identifiers and URL route segments) and
  `alloc/layout_advice` (both handle strings, so they are not in `core`).
* `actor/actor_result_policy`.
* `core/tensor` (checks for descriptions of vectors and matrices).

These stay in Java and Graal:

* `otp/supervisor` and `trace`: shared `actor/policy` and
  `alloc/perf_trace_buffer` do the same. Move their users, then delete them.
* `channel`, `process` and `statechart`: they need generic channels, child
  processes and `Symbol`, which the other compilers do not have yet.
* `source_budget_policy` and `cooperation_policy`: limits of Java's own compiler
  and interpreter.

### Measured effect of wave 1

In December each compiler's tree was measured with the wave 1 files pinned at their
existing paths. In every backend only comment lines changed, so adoption could not
change compiled behavior. That put eight of nine compilers at 50% or more; Java was
at 24%. Section 1 has the current numbers.

## 6. Gates and ratchet

In this repository (CI workflow `freestanding-library-layers.yml`):

* `node src/library-layers.mjs .`: every shared source is registered and layered.
* `tools/atto-stdlib`: `cargo fmt --check`, `clippy -D warnings` and
  `cargo test`, covering these cases (the 19 cases from the retired Python tests
  plus domain paths, in-place outputs, lock byte compatibility and the ratio).
* `atto-stdlib api-diff --require-notes`: a removed or changed public name has a
  note that says what to write instead. See
  [Changing the library](SHARED_STDLIB.md#changing-the-library).

In `generated-interfaces.yml`: the `.attoh`, `.atto.h`, `.attoabi` and `.attoi`
files of the units in `contracts/generated-interfaces-v1.json` match what the
pinned compiler writes. See [SHARED_STDLIB.md](SHARED_STDLIB.md#generated-interfaces).

In each compiler repository, once it adopts a lock:

```sh
# CI checks out atto-common-source at the commit named in vendor/atto-stdlib/lock.json
cargo run -q --manifest-path common/tools/atto-stdlib/Cargo.toml -- --compiler . check --upstream common
cargo run -q --manifest-path common/tools/atto-stdlib/Cargo.toml -- --compiler . ratio
```

Both run in the reusable workflow `shared-stdlib-admission.yml`.

**Ratchet:** with the workflow input `compare_base: true`, CI measures the pull
request and its base with the same tool and refuses a pull request that lowers the
shared part of `core`, `alloc`, `std` or `actor`. No number has to be kept up to
date by hand. It is on in Cranelift, Forge, Graal, HDL, Java, JS, LLVM, .NET and Rust.
Wasm turns it on with its next pin update.

**When a compiler refuses a shared file,** fix the compiler, or fix the shared file
for everyone. Do not edit the pinned copy. If neither is possible yet, keep the old
file as a variant and give the reason in the lock (`variant_reason`).

Evidence boundary: pinning and the ratio establish **source provenance
only**. A backend claims a unit only after it compiles, links and runs that
unit's positive and negative guests on an exact commit, as required by spec
§6 and atto-platform-conformance. A structural pass or an unexecuted CI job
is not evidence of execution.

## 7. Waves

| Wave | Scope | Exit criterion |
| --- | --- | --- |
| 0 | v1 catalog (`core/cmp`, `num`, `option`, `result`, `mem`, `alloc/arena`, `std/io`, `std/path`) and the pinning tool. Carries common #310 and #311 forward, with the tool ported to Rust. | merged here; backend drafts java#3510/#3513, llvm#2056/#2060, rs#1819/#1823 and net#993 re-run `sync` with `tools/atto-stdlib` (lock format unchanged) |
| 1 | The 42 units in §5. One PR per backend: lock, vendored copies, header-only source changes, CI `check` and `ratio --min` at the measured floor. | all nine backends pinned; floors recorded |
| 2 | **Relayer** the 21 units from finding 6 to the lowest admissible layer, after review of each, with backend registries updated together. **Reconcile** drift forks: `log`, `core/borrow_ranges`, `alloc/{slab,pool,deque,arc,weak,aligned,capacity_plan}`, `core/{cell,contracts,num,cmp,mem}`, `net/tcp_policy`. Gaps become `variant_reason` entries with an issue each. | llvm, net and rs ≥ 0.65 |
| 3 | **Upstream Java's portable code** (finding 5) here, then adopt it in the other backends. | java ≥ 0.50; every floor ≥ 0.50 |
| 4 | Hoist `actor/*` into `stdlib/actor/` (D1 is decided, §8). | no unpinnable shared source remains |

Each wave's compiler PRs run that compiler's normal library guest corpus. The
change is comment-only for wave 1, but the corpus still runs because the
vendored copies are new inputs to the build.

## 8. Decisions

* **D1, actor platform layer: decided 2026-12-26 (owner).** `stdlib/actor/` is a
  separate tree beside `std`, imported as `atto.actor/<unit>`. It may import
  `core`, `alloc` and `actor`. It may not import `std`, and no other layer may
  import it. It has no OS access, so a freestanding target that provides an
  actor runtime and an allocator can ship it. Actor-free compilers
  (`atto-source.mini`, `atto-source.hdl`) drop the whole tree.
  `actor/deployment` and `actor/code_lease` moved there first. Still to do:
  atto-spec reserves only the `core`, `alloc` and `std` roots, and no compiler
  registry resolves `atto.actor/*` yet.
* **D2, relayering authority: decided 2026-12-26 (owner).** A `std` unit may move
  to `core` or `alloc` when tests prove it: the unit must compile and pass its
  vectors as a guest on the backends that ship it. Passing the structural guard
  is not enough. Units named in the normative catalog (for example `std/time`)
  still need an atto-spec change first.
* **D3, borrowed arrays in `core`: decided 2026-12-31 (owner).** A `core` function
  may take an array that its caller lends to it, and change the elements when the
  parameter is `mut`. It may not create, return, store or take over one
  ([atto-spec](https://github.com/atto-lang/atto-spec/blob/main/decisions/2026-12-31-core-borrowed-arrays.md)).
  The layer guard admits exactly that.

## 9. Superseded statements

Updated in the same change: the README "Repository ownership and contribution
routing" paragraph, the README "Freestanding library reference guard"
paragraph, `AGENTS.md` ("backend ownership of implementations") and the
2026-11-26 clarification in `CANONICAL_ATTO_STDLIB.md`. Each now points here.
The exact-byte `canonical-stdlib-v1.json` reference manifest is unchanged.
