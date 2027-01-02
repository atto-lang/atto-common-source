# Freestanding core / alloc / std candidate source audit

This audit covers the structural source inventory. For production units
that compilers adopt from that inventory, see [shared stdlib source](SHARED_STDLIB.md).

Related normative specification: atto-lang/atto-spec PR #42. Integrated candidate for atto-common-source PR #30 from freestanding guard PR #23. The initial canonical `stdlib/core/identity.atto` stays unmodified; the canonical source byte manifest still independently pins its SHA and the other six `.atto` modules.

## Boundary

| Layer | May depend on | Never implicitly depends on |
| --- | --- | --- |
| `core` | other core modules; target primitives | allocator, std, OS, libc, foreign host library, stdio or scheduler |
| `alloc` | core, alloc, explicitly supplied allocator | std, OS, libc, host malloc |
| `std` | core, alloc, hosted adapters | portability without per-target capability approval |

All `stdlib/**/*.atto` files must have a manifest entry with the exact canonical path, layer, direct imports, capability requests and `NOT_EXECUTED` evidence state. A missing, duplicate or unclassified .atto source, undeclared import or upward dependency fails the structural gate. Import declarations are accepted only in the current conservative canonical forms `import module name from layer.file;`, `import namespace file from layer.file;` for a file that declares no module, or `import "stdlib/layer/file.atto";`. Unknown forms are rejected pending an AST-aware resolver, not silently allowed.

For shared production files, a quoted v1 built-in selector such as
`import module mem from core.mem;` resolves to the same audited
inventory path as `stdlib/core/mem.atto`. Hosted source using the `stdio`
namespace declares `os.stdio`.

The lexical guard ignores ordinary comments and string literals, but it is **not a compiler parser or a substitute for typed effect/linker analysis**. It catches a narrow banned set of host and allocator forms. Future compiler implementations must reject equivalent aliases, macros, dynamic/foreign imports, re-exports and generated calls, and verify the **final image**'s undefined symbols, relocations, host imports, startup, scheduler and panic handler. A mere import-free Wasm module or AOT build is not bare-metal guest proof.

## Structural tests

```sh
node --test tests/library-layers.test.mjs
node src/library-layers.mjs .
```

The test corpus contains successful core / alloc / std import graphs and mutation-driven rejection of upward dependencies, cyclic same-layer/self imports, host calls, missing inventory, malformed import syntax, implicit dynamic allocation, NUL/BOM source, symlinked library roots, unclosed source, and forged execution claims. These tests run on **host Node**, not on a real compiled Atto guest.

## Outstanding implementation gates

1. Link an Atto core-only image without libc, OS, host allocator or implicit runtime on a known Cortex-M/RISC-V target and execute it under QEMU/device.
2. Add a separate alloc-enabled test image with a platform-supplied bounded allocator and deterministic exhaustion.
3. Implement compiler graph and typed effect admission plus exact diagnostic/no-binary tests for all backends; guard actual compiler-emitted objects against unapproved undefined/host symbols.
4. Record per-backend source/tree SHA, toolchain, target, emitted binary, executable guest results and explicit NOT_EXECUTED/UNSUPPORTED status. Do not relabel structural tests as five-backend parity.

Current status: **seven-module structural candidate**. `freestandingGuestProved=false`, `backendParityCertified=false`. The seven canonical sources are uncompiled candidates; no `OwnedBytes` runtime guest or cross-backend AOT parity has been verified.

## Integration with the existing ByteBuffer candidate

[atto-common-source #30](https://github.com/atto-lang/atto-common-source/pull/30) proposes additional canonical `.atto` source files under `core`, `alloc`, and `std`. These remain draft source candidates; no actual guest/runtime parity is inferred. This guard's repository test now loads the checked-in layer manifest instead of assuming that `identity.atto` is forever the sole module. **This combined PR #30 candidate registers all seven checked-in `.atto` paths**, capabilities and actual direct imports in `contracts/library-layers-v1.json`. Both the SHA-256 canonical source manifest and structural guard must pass at the combined exact head before review or merge. An unlisted file is a hard failure; merely changing the test expectation is not acceptable.

Current cycle detection is structural; macros, generated imports, and final linker edges still require compiler-side admission. Root symlinks, UTF-8 BOM, NUL source and same-layer cycles are rejected conservatively before any freestanding proof can be claimed.

### Lexical and manifest admission hardening (2026-11-21)

The narrow structural scanner now handles balanced nested `/* ... */` comments up to depth 64 and ignores inert exact keyword **string literal tokens** (e.g. `"ffi"`, `"new"`). Real host/actor/allocator calls outside comments and strings are still rejected. Unsupported/unclosed/deeper comment forms fail closed. The layer selector rejects inherited prototype names (`constructor`, `toString`, `__proto__`), and manifest object/array checks reject hidden or accessor-backed metadata, including extra symbol keys. This prevents forged structural source/manifest shapes without implying AST-aware compiler effects, artifact linking, or Atto guest execution.

## Allocation-free measurement and sign refinement candidate

`stdlib/core/measure.atto` defines seven SI base dimensions, common exact linear units and an independent Information dimension with decimal/binary storage units. Its signed int/i32 interval aliases use the existing file-local Verified Core syntax. It is a shared reference prelude, not yet an importable public library: nominal cross-package identity, public type exports, generic and non-interval refinements, compound named units, absolute/affine temperature, and real guest execution are separately gated. No allocator or host dependency is required. Never add a sign as a dimension or unit. Production backend implementations remain independently owned. See atto-spec proposals/verified-core-quantities-v1.md and proposals/verified-core-refinements-v1.md. The byte and layer checks remain HOST_ONLY.

## Existing published paths and complete inventory (candidate)

The library inventory now registers all 15 existing checked-in `.atto` paths, including the three existing `stdlib/net/` modules and `stdlib/test.atto` as hosted std. These four paths are exact compatibility entries, not a new library layer or a general directory alias. Unknown paths remain rejected, and core/alloc cannot import these std entries. The test module declares allocator use; the three network policy/codec modules and two std policy modules declare pure source-level candidates. The derived linear measure declaration fragment is classified in core; structural admission does not establish independent compilation or resolution of its preceding declarations.

No source files are moved, no networking, host authority, allocator, or actor rules are changed, and no compilation or guest execution is certified. Every entry remains NOT_EXECUTED. The previous 8-entry inventory was stale relative to the current tree.

## Separate canonical library source ledger reconciliation (candidate)

The source identity ledger under `library/` is distinct from the structural layer inventory under `stdlib/`. The broader Python suite on PR #192's first head failed in 16 setup cases because it still required a physical `numeric.ores` copy removed from the current tree. The migrated PR #90 records the conflict with a single canonical source. This candidate keeps `numeric.atto` and all eight historical pins unchanged, adds independent exact pins for the existing collections, future and protocols sources, and rejects physical legacy `.ores` copies even when byte-identical. This is a proposed explicit roster update for review; it does not alter module contents, prove the semantic effects of those modules or change compiler logical import alias resolution. The canonical ledger remains SOURCE_ONLY_NOT_COMPILED. Exact Git tree comparison: 11/11 .atto entries match both the manifest and the independent pin map, no physical .ores sources in those library roots. The focused Node suite passed 20/20 on prior head f75a09d0; the updated Python suite and complete candidate require exact-head CI.

## Shared-library wave 1 inventory (2026-12-11)

The inventory now registers 71 checked-in `.atto` paths: the v1 catalog units from #310/#311 and the 42 wave 1 units in [STDLIB_SHARING_PLAN_V1.md](STDLIB_SHARING_PLAN_V1.md). Units may sit one domain level below their layer (`stdlib/<layer>/policy/`, `stdlib/std/net/`). The layer stays the first path segment, so the existing `layerOf` rule classifies them without new aliases. The structural guard admits all 71 sources. The plan lists 21 wave 1 units that the guard would also admit at a lower layer, for review in wave 2. Every entry remains NOT_EXECUTED.

## Planning explicit compiler imports

Use the pinned Rust tool's `profile` and `check-profile` gates described in
[shared stdlib source](SHARED_STDLIB.md). Pass the resulting eligibility JSON
and checked adoption lock to `planCompilerImports` in `src/library-layers.mjs`.
Read the layer manifest and source tree from the same trusted upstream revision.
The compiler supplies its backend name, the requested layer ceiling, resolved
canonical source paths for **all** imports before pruning, and explicit target
grants. Do not accept this policy from the guest.

The plan orders dependencies before importers and rejects missing transitive
adoptions, upward imports, mismatched pins and missing grants. A pure hosted
module still requires the std profile. A pure module depending on alloc still
requires the allocator grant. The lower-level `planLibraryImports` checks the
source graph without establishing backend eligibility. Neither API validates
binary linkage, supplies an allocator, verifies local variant semantics or
grants runtime access. Their execution status remains NOT_EXECUTED.
