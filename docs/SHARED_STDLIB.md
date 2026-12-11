# Shared core, alloc and std source

Portable library implementations live in `atto-common-source/stdlib`.
Compiler repositories select what they ship by unit and target profile.
The compiler's built-in library registry controls imports and layer and
capability admission. Backend-local implementations and adapters retain
their owners and the public unit contract.

## Adopting a unit

1. Add an entry to `vendor/atto-stdlib/lock.json` in the compiler repository.
   The entry has an upstream `source` under `stdlib/` and an `output` at the
   compiler's existing `library/` or `stdlib/` path. The lock has version 1,
   one upstream pin and a nonempty `units` list.
2. If an existing flat module has backend-only exports, move those declarations
   to `vendor/atto-stdlib/extensions/<layer>/<unit>.atto.inc` and add the
   `extension` path. Source assembly places the local declarations before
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

   ~~~sh
   python3 tools/shared-stdlib.py sync --upstream ../atto-common-source --revision UPSTREAM_COMMIT
   python3 tools/shared-stdlib.py check --upstream ../atto-common-source
   ~~~

4. Commit the lock, upstream copies, extensions, and compiler library sources
   together. Fix portable algorithms upstream. Each compiler can update its
   pin or roll it back independently.

The compiler's local copy of `tools/shared-stdlib.py` verifies the lock and
source assembly offline with `check`. Passing `--upstream` additionally
compares the vendored bytes with the pinned Git tree. The ordinary build
consumes the checked-in source through its existing registry and packaging.
Keep the upstream and consumer copies of the tool in sync when changing the
pin format.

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
