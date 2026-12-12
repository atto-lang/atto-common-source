# Shared core, alloc and std source

Keep portable Atto implementations in [atto-common-source/stdlib](../stdlib).
Aim for **at least 50% shared source per applicable layer and compiler**, with
**approximately 80%** as the design target. A layer that can share more may
do so. Keep compiler intrinsics, ABI and host bindings, allocator and actor
ownership enforcement, scheduler integration and target-specific behavior in
the compiler repository. Compiler-local `stdlib/` or existing `library/`
paths are appropriate for those units and for checked-in outputs of the
shared-source sync.

- **Core** owns freestanding, allocation-free primitives and policies. It
  cannot depend on alloc, hosted std, or host capabilities.
- **Alloc** can depend on core. Share collection algorithms and allocation
  policy where possible. Keep actual memory ownership, allocation and runtime
  enforcement behind the backend's typed primitives.
- **Std** can depend on core and alloc. Share portable facade, codec and policy
  code. Keep OS, network, filesystem and clock access behind the relevant typed
  capability boundary.

The language and public API semantics remain in AttoSpec. The compiler's
built-in registry still controls import, layer and capability admission. Keep
existing public exports, profile behavior and packaging when replacing a
local implementation.

## Adopt a unit

1. Select a canonical source under `stdlib/{core,alloc,std}/` and map it
   once in `vendor/atto-stdlib/lock.json` to the existing compiler path.
   Start with a version 1 lock with `"upstream": null` and at least one unit.
   For example:

   ```json
   {
     "version": 1,
     "upstream": null,
     "units": [
       { "source": "stdlib/core/cmp.atto", "output": "library/core/cmp.atto" }
     ]
   }
   ```

2. Where a backend has additional declarations, supply a matching
   `vendor/atto-stdlib/extensions/<layer>/<unit>.atto.inc` as the unit's
   `extension`. Sync places this source immediately before the final standalone
   `end`. The canonical bytes retain their order. A full local implementation
   instead supplies a nonempty `variant_reason`. Its existing output is
   preserved and separately pinned. Qualify either adaptation through the
   normal compiler and target build.
3. From the compiler checkout with a sibling common-source checkout, sync from
   a reviewed commit and verify both local bytes and the upstream object:

   ```sh
   cargo run --locked --manifest-path ../atto-common-source/tools/shared-stdlib/Cargo.toml -- \
     sync --upstream ../atto-common-source --revision UPSTREAM_COMMIT
   cargo run --locked --manifest-path ../atto-common-source/tools/shared-stdlib/Cargo.toml -- \
     check --upstream ../atto-common-source
   ```

4. Commit the lock, verified vendored input, generated output and optional
   extension together. The production compiler consumes the checked-in source
   through its existing registry and packaging. Fix shared algorithms upstream,
   then advance consumer pins. Each compiler can roll back its pin independently.
5. Run the production library packaging and guest corpus. Exercise retained
   local exports, layer and capability denial, reserved-module shadowing and
   unsupported-profile behavior. Record the exact compiler commit and tree,
   target profile, upstream source digest, packaged-source proof and executed
   guest result.

## Current catalog additions

The catalog adds `core/mem`, `core/num`, `core/option`, `core/result`,
the bounded cursor policy in `alloc/arena`, hosted `std/io`, and the two
source choices for `std/path`. Arena registration requires allocator
admission. POSIX and Windows continue to resolve through one built-in unit
identity and the compiler’s target selector.

## Measure and enforce

Run the committed-tree audit after committing the compiler files:

```sh
cargo run --locked --manifest-path ../atto-common-source/tools/shared-stdlib/Cargo.toml -- \
  audit --upstream ../atto-common-source --upstream-ref refs/remotes/origin/main --require-lock
```

The audit counts tracked `.atto` and legacy `.ores` bytes in `stdlib/`,
`library/`, `core/` and `alloc/`. It excludes fixture and experimental
subtrees named `tests`, `fixtures`, `testdata` and `experimental`. It
reports file counts and bytes per layer and in aggregate. Coverage is an
inventory measure. Reconcile this inventory with each compiler's actual
registry and package before claiming production coverage. Review any shipped
units found outside these roots and any fixtures stored beside production code.

Credit requires a lock whose upstream commit and tree, original input,
optional extension and assembled output validate against Git objects. Only the
canonical contribution in an assembled unit earns shared bytes. Full variants
and unpinned copies contribute local bytes. The vendored source cache stays out
of the denominator. Treat byte share as a trend and review changes in module
ownership alongside it.

Use the [shared ownership workflow](../.github/workflows/shared-stdlib-admission.yml)
from a full reviewed commit SHA. Start with report-only on unpinned compilers.
Set `require_lock: true` with the first production unit. Draft consumers can
explicitly name the shared-source staging ref. Production consumers use
`refs/remotes/origin/main`. After a compiler reaches the 50% floor in each
applicable layer and verifies registry and guest integration, set `minimum: 50`
and make the ownership check required. Monitor already-adopted units during every
pin update and treat falling coverage as a review item before the floor is active.
Source admission, compiler execution and hosted CI results are recorded separately.

See the [fleet audit and rollout](STDLIB_OWNERSHIP_AUDIT.md) for measured baselines,
the migration order and backend PRs.
