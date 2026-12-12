# Standard-library ownership audit and rollout

Snapshot taken December 11, 2026. The goal is a 50% shared floor and roughly
80% shared portable Atto source per applicable layer and compiler. See the
[adoption guide](SHARED_STDLIB.md) for ownership, measurement and CI.

## Default-branch baseline

The audit checked all 14 active `atto-source.*` repositories returned by the
organization inventory. These are counts of tracked library-root sources at
the linked commits. The 11 repositories with in-scope files had no
`vendor/atto-stdlib/lock.json`. Verified production-pinned share is therefore
0% across this measured inventory. The remaining three have no files matching
the scope and are recorded as unmeasured. This inventory excludes compiler
host implementations and does not yet resolve each backend's packaged module
registry.

| Compiler snapshot | Core files | Alloc files | Std files | Total bytes |
| --- | ---: | ---: | ---: | ---: |
| [Atto self-hosted](https://github.com/atto-lang/atto-source.atto/tree/8b8c952070051761700b45ab85eae0a658c3c725) | 8 | 1 | 4 | 14,241 |
| [Cranelift](https://github.com/atto-lang/atto-source.cranelift/tree/bf34284099c78caf6f3b860b92a45d4db8914b14) | 19 | 6 | 29 | 188,111 |
| [Forge](https://github.com/atto-lang/atto-source.forge/tree/97af4041a9b5b52725cbd3bf5b75f2d68aa7b7ed) | 19 | 7 | 33 | 194,493 |
| [HDL](https://github.com/atto-lang/atto-source.hdl/tree/a6b2d268346af2b441f39ef6ff759ec6e1192280) | 21 | 5 | 22 | 130,205 |
| [Java](https://github.com/atto-lang/atto-source.java/tree/4fbac6c1f78b5ebaf081c2ad7ea884ca2bf9f683) | 15 | 26 | 80 | 500,750 |
| [JS](https://github.com/atto-lang/atto-source.js/tree/10f7f4fcbd741247c7d59143aea738829195e461) | 22 | 7 | 27 | 173,887 |
| [LLVM](https://github.com/atto-lang/atto-source.llvm/tree/77fe70ee4de0e9d19b28fc3da4f13e850318c434) | 21 | 13 | 71 | 344,532 |
| [.NET](https://github.com/atto-lang/atto-source.net/tree/a9ebb498bdfdac0da308b34c8aba24e7381e8774) | 27 | 9 | 41 | 274,200 |
| [Realtime](https://github.com/atto-lang/atto-source.realtime/tree/2aa12750627d2d1008596706939468f4a2f38a33) | 8 | 1 | 4 | 12,029 |
| [Rust (rs)](https://github.com/atto-lang/atto-source.rs/tree/c92156b7359f09b5a641dde090eb8a6d160584f8) | 23 | 10 | 31 | 198,788 |
| [Wasm](https://github.com/atto-lang/atto-source.wasm/tree/093fe901b9643d7e68be97167c3c3844b93909f2) | 19 | 7 | 39 | 220,232 |
| [Mini](https://github.com/atto-lang/atto-source.mini/tree/d62fa3434152934e6b8708508ad56ed8ec4d2486) | 0 | 0 | 0 | 0 |
| [Rust (rust)](https://github.com/atto-lang/atto-source.rust/tree/f4652f12351f43622655b4d2bf6559719ceed0c0) | 0 | 0 | 0 | 0 |
| [Wasmtime](https://github.com/atto-lang/atto-source.wasmtime/tree/6db2146e8b5c1ef7f572d1aefe947eb27d38b654) | 0 | 0 | 0 | 0 |

Java and LLVM share 38 same-path files across the audited library roots.
Eighteen have identical Git blobs and 20 have differing blobs. The identical
set includes actor guest fixtures, so this figure is a list of review
candidates. Promising production reviews include `stdlib/core/convert.atto`,
`stdlib/policy/{core/arena_limits,alloc/arena_lifecycle}.atto` and the
HTTP/3 and QUIC codec and policy files. Compare actual exports, effect
boundaries and registry use before promotion. Divergent `alloc/vec`,
`alloc/text_fmt`, `std/collections` and `std/io` need a shared policy or
module review before deduplication.

## Existing adoption drafts

The Rust audit revalidated the following wave-two draft locks against their
exact upstream Git commits. These shares measure source ownership only.
The common-source wave-one pilot and wave-two catalog are
[#310](https://github.com/atto-lang/atto-common-source/pull/310) and
[#311](https://github.com/atto-lang/atto-common-source/pull/311).

| Compiler | Pilot | Wave-two snapshot (short SHA) | Core | Alloc | Std | Total |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Java | [#3510](https://github.com/atto-lang/atto-source.java/pull/3510) | [#3513](https://github.com/atto-lang/atto-source.java/pull/3513) (`dd326112`) | 16.13% | 0.84% | 0.09% | 1.42% |
| LLVM | [#2056](https://github.com/atto-lang/atto-source.llvm/pull/2056) | [#2060](https://github.com/atto-lang/atto-source.llvm/pull/2060) (`4baa6d21`) | 9.11% | 0.00% | 0.41% | 1.43% |
| Rust | [#1819](https://github.com/atto-lang/atto-source.rs/pull/1819) | [#1823](https://github.com/atto-lang/atto-source.rs/pull/1823) (`7cd829fa`) | 15.55% | 3.67% | 0.83% | 3.99% |

LLVM's arena, Option and Result are explicit full variants. Java's POSIX and
Windows path units are full variants. Each earns zero shared bytes. The
historical numeric guest migration has its own [tracking issue](https://github.com/atto-lang/atto-common-source/issues/66).

## Rollout

1. **Establish the path.** Qualify and land the comparison source and Rust
   lock tooling in #310. Java, LLVM and Rust consume the pinned comparison
   through the normal registry. Port the stacked #311 consumers to the same
   Rust tooling, preserving their full-variant and extension behavior.
2. **Broaden compiler coverage.** Wire the ownership report in .NET, Wasm,
   Cranelift and Forge. Move comparison plus one portable policy into each
   ordinary build after confirming export and target behavior. Establish
   equivalent acceptance criteria for JS, HDL, realtime and self-hosted.
   For the three empty inventories, identify the runtime or package owner and
   actual library load path first.
3. **Move enough source to reach the floor.** Consolidate core conversions and
   numeric operations, then shared allocation and growth policies and portable
   collection algorithms. Prioritize hosted codecs, path/text policies and
   collection facades by shipped byte footprint. Keep allocator/runtime hooks,
   OS bindings and profile-specific failures behind backend interfaces.
4. **Make the floor enforceable.** Configure the 50% floor only when a backend
   meets it across all applicable layers. Require current ownership check and
   real positive/negative guest evidence. Review each backend's coverage and
   remaining local variants when it approaches 80%.

The rollout is tracked in [#327](https://github.com/atto-lang/atto-common-source/issues/327).
