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

## 2. Layers, as in Rust

Atto follows Rust's `core` / `alloc` / `std` split so that library code can run
without an operating system.

| Layer | May use | May import | Runs on |
| --- | --- | --- | --- |
| `core` | nothing: no heap, OS, scheduler or host | `core` | bare metal, `wasm32-unknown-unknown`, HDL, every hosted target |
| `alloc` | `core` plus an explicit allocator provider | `core`, `alloc` | any target that names an allocator; still no OS |
| `std` | a hosted runtime (files, clocks, network, processes) | `core`, `alloc`, `std` | hosted targets only |

Rules for shared source:

1. **Put each unit in the lowest layer it qualifies for.** A pure validation
   policy belongs in `core` even if today's callers are hosted. Code moves up a
   layer only for a real dependency (heap, then OS).
2. The actor platform (`spawn`, `actor`, `supervisor`, mailboxes) is **not**
   part of `core`, `alloc` or `std`. `src/library-layers.mjs` rejects it in all
   three. See §8, decision D1.
3. Every `.atto` file under `stdlib/` is registered in
   `contracts/library-layers-v1.json` with its layer, imports and capabilities.
   `node src/library-layers.mjs .` fails closed on an unregistered file, an
   upward import, a cycle, a host or actor construct in the wrong layer, or an
   undeclared allocation. This check is structural only. It is not proof that
   any compiler builds the unit.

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
| `stdlib/alloc/env.atto` | 8 | 58 | cranelift, forge, java, js, llvm, net, rs, wasm |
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
* Not hoisted: the integer-array units `core/{slice,iter,cmp}`, 329 lines,
  identical in 8 backends (in llvm, net and rs as `slice_array`,
  `iter_array` and `cmp_array`). They do not allocate, but they take
  `Array<int>`, which the layer guard does not admit in `core`. See D3.
* Still local in 7 backends: `alloc/string`. The shared source uses in-class
  methods and explicit `borrow!`; the copies use `pub mtd (Utf8String self)`
  receivers. Adopting it needs a guest run on each compiler.

### Measured effect

Each compiler's `origin/main` tree was given a lock that pins every wave 1 unit
at its existing path. It was synced from this branch and measured with
`atto-stdlib ratio`. In every backend, only comment lines changed (0
non-comment lines), so adoption cannot change compiled behavior.

| Backend | Shared after wave 1 | Units pinned |
| --- | ---: | ---: |
| js | 82.7% | 31 |
| cranelift | 81.3% | 32 |
| forge | 81.2% | 36 |
| wasm | 79.5% | 39 |
| hdl | 68.3% | 20 |
| rs | 65.0% | 29 |
| net | 55.2% | 35 |
| llvm | 50.2% | 41 |
| java | 23.7% | 28 |

Wave 1 alone puts eight of nine backends inside or above the 50–80% band.

## 6. Gates and ratchet

In this repository (CI workflow `freestanding-library-layers.yml`):

* `node src/library-layers.mjs .`: every shared source is registered and layered.
* `tools/atto-stdlib`: `cargo fmt --check`, `clippy -D warnings` and
  `cargo test`, covering 26 cases (the 19 cases from the retired Python tests
  plus domain paths, in-place outputs, lock byte compatibility and the ratio).

In each compiler repository, once it adopts a lock:

```sh
# CI checks out atto-common-source at the commit named in vendor/atto-stdlib/lock.json
cargo run -q --manifest-path common/tools/atto-stdlib/Cargo.toml -- --compiler . check --upstream common
cargo run -q --manifest-path common/tools/atto-stdlib/Cargo.toml -- --compiler . ratio --min <floor>
```

**Ratchet:** a backend's `--min` floor is its last measured ratio, rounded down
to 0.05. A pull request may raise the floor and may not lower it without a
written reason in its description, for example a new backend-specific
adapter. The target is a floor of at least 0.50 for every backend by the end
of wave 3.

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
| 4 | Hoist `actor/*` once D1 is decided. | no unpinnable shared source remains |

Each wave's compiler PRs run that compiler's normal library guest corpus. The
change is comment-only for wave 1, but the corpus still runs because the
vendored copies are new inputs to the build.

## 8. Open decisions

* **D1, actor platform layer.** The guard keeps actor constructs out of
  `core`, `alloc` and `std`, but 8 backends ship identical `actor/*` sources.
  Options: (a) a fourth shared tree `stdlib/actor/` for a separate
  `atto.actor/*` selector root that may import `core` and `alloc` (and `std`
  only on hosted targets); (b) fold it into `std`, and allow actor constructs
  there. Recommendation: (a). It keeps the actor platform usable on
  freestanding targets that provide a scheduler, which matches the
  shared-process TenantVM model. It needs an atto-spec decision before
  wave 4.
* **D2, relayering authority.** Wave 2 moves units such as `std/quic` and
  `std/websocket` to `core`. That makes them available on more targets and
  never fewer, but the spec's v1 catalog lists some names (for example
  `std/time`) under a fixed layer. Recommendation: relayer only units that are
  not in the normative catalog. Propose catalog changes to atto-spec
  separately.
* **D3, borrowed arrays in `core`.** The integer-array slice, iterator and
  compare units only read an array their caller already owns, as Rust's
  `core::slice` does. `Array<int>` is a heap-backed type, so the guard
  rejects it in `core`. Options: (a) a non-owning `Slice<T>` parameter type
  that `core` admits; (b) put these units in `alloc`, which means moving them
  out of each compiler's top-level `core/` folder. Recommendation: (a), since
  slices without a heap are what freestanding targets need.

## 9. Superseded statements

Updated in the same change: the README "Repository ownership and contribution
routing" paragraph, the README "Freestanding library reference guard"
paragraph, `AGENTS.md` ("backend ownership of implementations") and the
2026-11-26 clarification in `CANONICAL_ATTO_STDLIB.md`. Each now points here.
The exact-byte `canonical-stdlib-v1.json` reference manifest is unchanged.
