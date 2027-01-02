# Shared core, alloc and std source

Portable library implementations live in `atto-common-source/stdlib`.
Compiler repositories select what they ship by unit and target profile.
The compiler's built-in library registry controls imports and layer and
capability admission. Backend-local implementations and adapters retain
their owners and the public unit contract.

What belongs in shared source versus a compiler repository, the 50–80% share
target and the migration waves are in
[STDLIB_SHARING_PLAN_V1.md](STDLIB_SHARING_PLAN_V1.md). This page is the
mechanics.

## Adopting a unit

1. Add an entry to `vendor/atto-stdlib/lock.json` in the compiler repository.
   The entry has an upstream `source` and an `output`. The lock has version 1,
   one upstream pin and a nonempty `units` list.
   * `source` is `stdlib/<layer>/<unit>.atto` or, for a domain group,
     `stdlib/<layer>/<domain>/<unit>.atto` (for example
     `stdlib/core/policy/mem.atto` or `stdlib/core/net/udp.atto`). The layer
     always comes first. Names are lowercase identifiers of at most 64 bytes.
   * `output` is the compiler's existing path for the unit under its
     `stdlib/`, `library/`, `core/`, or `alloc/` tree, with the same file name
     as `source`. A top-level `core/` or `alloc/` path must match the
     upstream layer.
     Adopting a unit never moves or renames a backend file, and the
     compiler's registry keeps deciding import selectors.
2. If an existing flat module has backend-only exports, move those declarations
   to `vendor/atto-stdlib/extensions/<layer>/[<domain>/]<unit>.atto.inc` and add
   the `extension` path. Source assembly places the local declarations before
   the module's final standalone `end`, preserving the shared declarations
   and bodies byte-for-byte. An unextended module is copied whole.
   If the shared source uses file-scope functions and the compiler requires
   a named module, set `"module_wrap": true`. Sync encloses the shared bytes
   in `define module <unit> as` and `end` using the source file name.
   A unit can use one of a wrapper, an extension, or a full variant.
   A complete backend variant stays at the compiler's existing source path.
   Give its lock entry a `variant_reason` in place of an extension. Sync
   retains those local bytes and records their hash alongside the upstream
   source hash. Platform-specific source filenames still resolve through
   the normal compiler target selector.
3. Run the sync from the compiler checkout. It reads an immutable Git object
   from a local upstream checkout and records the commit, tree, and SHA-256
   of each upstream source, local extension if present, and assembled source.
   Nothing is written unless every unit validates.

   ~~~sh
   T=../atto-common-source/tools/atto-stdlib/Cargo.toml
   cargo run -q --manifest-path "$T" -- --compiler . sync --upstream ../atto-common-source --revision UPSTREAM_COMMIT
   cargo run -q --manifest-path "$T" -- --compiler . check --upstream ../atto-common-source
   cargo run -q --manifest-path "$T" -- --compiler . ratio --min 0.5 --list 20
   ~~~

4. Commit the lock, upstream copies, extensions, and compiler library sources
   together. Fix portable algorithms upstream. Each compiler can update its
   pin or roll it back independently.

The tool is `tools/atto-stdlib` (Rust) in this repository.
`check` without `--upstream` verifies the lock, vendored copies and assembled
sources offline. Existing version 1 locks remain valid.

Compiler CI can call `.github/workflows/shared-stdlib-admission.yml` at an
exact tool commit. The workflow verifies the compiler's committed lock and
source blobs, checks the upstream pin against trusted source history, and
reports each layer's coverage in the run summary. The upstream source pin
and the workflow revision can advance independently.

~~~sh
cargo run --locked --manifest-path "$T" -- --compiler . audit \
  --upstream ../atto-common-source --upstream-ref refs/remotes/origin/main --require-lock
~~~

## Changing the library

Every compiler pins a commit of this repository, so a change here breaks nobody
until a compiler moves its pin. Then it can break that compiler's users. These
rules keep that small and make it visible:

1. **Adding is free.** New units, functions, methods, overloads and implemented
   interfaces need nothing extra.
2. **Removing or changing a public name needs a note.** Add a row to
   `contracts/library-changes-v1.tsv` in the same pull request: the unit, the
   name, `removed` or `changed`, the date, and what to write instead. Notes stay
   in the file, because a compiler may move over many versions at once. Keep the
   rows sorted.
3. **Prefer adding.** If the old name can stay and call the new one, keep it. Remove
   it once no compiler repository and no guest program uses it.
4. **Bodies and results.** The tool cannot see that a function now gives another
   answer. The guest programs can: a pull request that changes an expected result
   explains why in its description.

These count as a change, because each can stop a program from compiling:

| Change | Why |
| --- | --- |
| a parameter's type, name, order, `mut` or `rebind` | callers pass it, and may name it |
| a return type, or `susp` added or taken away | callers use the result or wait for it |
| a case added to or taken from an enum | a `match` names every case |
| a member added to or taken from an interface | every class that implements it needs it |
| the scale of a unit of measure | numbers get another meaning |

Comments, line breaks, `->` instead of `:`, and moving a method into or out of its
class do not count.

~~~sh
# What must users change when a compiler moves from OLD to NEW?
cargo run -q --manifest-path "$T" -- api-diff --upstream ../atto-common-source --baseline OLD --revision NEW
# Every public name and its signature
cargo run -q --manifest-path "$T" -- api --upstream ../atto-common-source --revision NEW
~~~

Put the first output in the pull request that moves the pin if it lists anything as
`removed` or `changed`. CI here runs it with `--require-notes` for every pull request.

## Generated interfaces

Units listed in `contracts/generated-interfaces-v1.json` ship four files beside
their source. `attoc` from `atto-source.rs` writes them. Never edit them by hand.

| File | Reader |
| --- | --- |
| `<unit>.attoh` | Atto declarations without bodies |
| `<unit>.atto.h` | a C11 or C++17 header |
| `<unit>.attoabi` | JSON about the compiled side: C symbols, calling convention, machine types |
| `<unit>.attoi` | JSON about meaning: Atto types, defaults, ownership, effects and an interface fingerprint |

They sit beside the source because a unit's path is its identity here, and its
public signatures are shared content, as its source is. Compiler locks pin only
`.atto` sources, so adopting a unit is unchanged.

After changing a listed unit's public signatures, or to list another unit, build
`attoc` at the `generator` revision in the contract and run:

~~~sh
node tools/stdlib-interfaces.mjs write --attoc ../atto-source.rs/target/debug/attoc
~~~

`.github/workflows/generated-interfaces.yml` runs the same tool with `check`. It
fails on a committed file that differs, is missing, or has no listed unit, and on
two units that export the same C symbol. A change to a body or a comment does not
change the files.

Only units whose public declarations are all `int` and `bool` functions can be
listed. `attoc` rejects any other export instead of leaving it out. A header is
not a library: the workflow builds the units under `linked` with `attoc-c` from
`atto-source.c` and calls them from C. That compiler does not accept
`define module` yet, so units that declare one ship a header without a link test.

## Share ratio

`ratio` counts code lines (non-blank, not a `//` comment) in the compiler's
library roots. Lines that come verbatim from a pinned,
non-variant unit are shared. Everything else is backend-local, including
extension bodies and whole-file variants. Test programs are not library code
and are left out: files in a `tests`, `fixtures` or `testdata` folder, and
files named `guest_*`. The report gives their number as `test_programs`.
`audit` leaves out the same files, and `experimental` folders. A checkout whose lock does not
verify has no ratio. `--min` fails the run below a floor. `--list N` prints the
largest backend-local files, which is the hoisting worklist.

`audit` measures committed Atto source bytes separately for `core`, `alloc`,
and `std` using the compiler's tracked library roots. The first rows include
both `.atto` and legacy `.ores` sources. The `atto_only_*` rows measure the
same layers using only `.atto` files. Wrapper and extension bytes count as
backend-local. `--minimum PERCENT` applies to the first series, retaining
the existing floor when the `.atto`-only report is added. Use the audit for
reproducible CI coverage and the line ratio to prioritize which files to
share next.

Set the reusable workflow input `compare_base: true` once a compiler is
ready to enforce its existing coverage. For pull requests and merge queues
it compares both byte series by layer against GitHub's exact base commit.
This permits first adoption against a base without a lock. A pinned layer
cannot disappear or lose share while the comparison is enabled. The CLI
accepts `--baseline REV` for the same comparison locally.

## Explicit backend variants

A profile that requires a full local implementation rather than an extension
may declare a nonempty `variant_reason` in its unit. This is mutually exclusive
with `extension`. Sync pins the canonical reference bytes and the existing
local output independently; it never substitutes the canonical body for a
missing variant. Updating a pin preserves local variant bytes. Offline checks
detect unrecorded changes to either input. The reason records provenance and
does not prove behavioral equivalence, capability admission, or profile support.
The compiler must qualify that variant with the same public contract and
actual positive and negative guest tests.

## First adoption

The `core/cmp` pilot shares its four scalar ordering operations. Backends
that ship additional comparisons retain those exports in local extensions.
Run the existing library guest corpus, including import rejection, and
exercise the retained exports. Record the compiler commit and tree, target
profile, upstream and assembled source hashes, and executed guest result.
The structural inventory establishes layer admission. Executed evidence
belongs to each compiler and target.

The first wider catalog covers `core/mem`, `core/num`, `core/option`,
`core/result`, the bounded cursor policy in `alloc/arena`, and hosted
`std/io` and `std/path` sources. Arena registration still requires the
compiler's allocator admission. POSIX and Windows path sources share one
built-in identity and are selected by the compiler's target profile.

Wave 1 of the sharing plan adds 42 units that were already identical in code
across three to nine backends. See the plan for the list and measured ratios.

## Core borrow ranges

`stdlib/core/borrow_ranges.atto` exports six pure scalar predicates. Ranges
are half-open. A valid empty range overlaps nothing, even inside another
range. Invalid ranges always count as overlapping and deny a mutable split.
Subtract only after ordering and bounds checks so the endpoint can be tested
without overflowing signed 64-bit arithmetic.

Reader admission requires a positive limit of at most 1024, capacity, no
active writer and zero queued writers. Writes require zero readers and no
writer. A move additionally requires a live owner. These are preflight
decisions. The compiler must still establish identity, lifetime and aliasing,
and the runtime must enforce any necessary synchronization.

Backends supporting top-level functions can copy the unit directly. Backends
requiring a named module should pin the reference and retain their module as
a declared variant. Keep the same six signatures and run the 64 cases in
`atto-platform-conformance/contracts/atto-core-borrow-ranges-v1.json`.

## Profile-filtered adoption (candidate)

The existing Rust tool can emit a deterministic eligible-source manifest from an
immutable upstream Git revision and audit a staged lock subset:

```sh
T=../atto-common-source/tools/atto-stdlib/Cargo.toml
cargo run --locked --manifest-path "$T" -- profile --backend mini --upstream ../atto-common-source --revision UPSTREAM_COMMIT
cargo run --locked --manifest-path "$T" -- --compiler . check-profile --backend mini --upstream ../atto-common-source
```

The profile check verifies the lock's exact source and assembled bytes, refuses
excluded units and missing adopted dependencies, and rejects Mini extensions and
variants until separately reviewed adapter admission exists. The complete eligible
set is not a promise that all units are implemented. Staged adoption is permitted
only if dependency-closed. Legacy catalog paths outside the existing sync tool's
path grammar must be normalized before adoption, not silently shadowed. This
checks shared units, not backend-local imports, runtime linkage or permissions;
compiler registry and real guest tests remain mandatory.

For Mini, check-profile additionally requires the lock's upstream commit and tree to equal the independently pinned upstream checkout HEAD. CI must select and verify that trusted checkout independently of the lock. Persistent integration regressions exercise historical-pin substitution, extra files, cross-layer aliases, symlinks and the full-vs-Mini deployment boundary.

### Reusable CI profile admission

The existing `shared-stdlib-admission.yml` accepts an optional `profile_backend` input. A compiler selecting it must also set `require_lock: true`; invalid backend identifiers are rejected. Mini must select `mini` and pin `tool_revision` independently to the reviewed common revision. This augments the committed-source provenance audit with profile-aware source and dependency admission; it does not replace native compiler tests. The canonical source CI executes the tool's regression suite, strict lint, formatting and both Mini and LLVM manifest generation.

Mini also scans the standalone `std` root for unpinned sources. A missing optional top-level root is permitted, but a missing enumerated child, non-directory root or dangling symlink is rejected. This is a checkout inventory check, not a concurrent filesystem sandbox.
