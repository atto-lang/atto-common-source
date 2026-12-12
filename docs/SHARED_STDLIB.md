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
     `stdlib/core/policy/mem.atto` or `stdlib/std/net/udp.atto`). The layer
     always comes first. Names are lowercase identifiers of at most 64 bytes.
   * `output` is the compiler's existing path for the unit, anywhere under its
     `stdlib/` or `library/` tree, with the same file name as `source`.
     Adopting a unit never moves or renames a backend file, and the
     compiler's registry keeps deciding import selectors.
2. If an existing flat module has backend-only exports, move those declarations
   to `vendor/atto-stdlib/extensions/<layer>/[<domain>/]<unit>.atto.inc` and add
   the `extension` path. Source assembly places the local declarations before
   the module's final standalone `end`, preserving the shared declarations
   and bodies byte-for-byte. An unextended module is copied whole.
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

The tool is `tools/atto-stdlib` (Rust) in this repository. A compiler's CI
checks out `atto-common-source` at the commit named in its lock and runs
`check --upstream` with the tool from that checkout. The tool version is
pinned together with the sources it verifies, and no copy of the tool lives in
compiler repositories. `check` without `--upstream` verifies the lock,
vendored copies and assembled sources offline. Lock version 1 output is
byte-identical to the retired `tools/shared-stdlib.py`, so existing locks
remain valid.

## Share ratio

`ratio` counts code lines (non-blank, not a `//` comment) in the compiler's
`stdlib/` and `library/` trees. Lines that come verbatim from a pinned,
non-variant unit are shared. Everything else is backend-local, including
extension bodies and whole-file variants. A checkout whose lock does not
verify has no ratio. `--min` fails the run below a floor. `--list N` prints the
largest backend-local files, which is the hoisting worklist.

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
