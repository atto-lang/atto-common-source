# Shared stdlib backend profiles v1

Which shared `stdlib/` modules the declared compiler profiles select. Additional compiler repositories need their own reviewed profile before inclusion.
Not every compiler ships the same standard library. `atto-source.mini` is
actor-free (tasks + `await` only, no hot code loading), and
`atto-source.hdl` is pure freestanding core. The C backend's initial
shared-library distribution is a hosted policy-only profile with scalar C ABI
units. The selection excludes the actor layer. Hosted wrappers can be
source candidates, with provider admission governed by compiler execution
and permission gates. Standalone C guest actor support is qualified separately.

- `modules.tsv`: one row per `stdlib/**/*.atto` file, with its layer and
  the language features it requires, and explicit feature domains.
- `backends.tsv`: one row per declared compiler profile, with its library mode (from
  atto-target-profiles `freestanding-target-modes-v1`), its concurrency
  model, and the features it declares unsupported.

A backend ships a module when the module's layer is in the backend's
library mode and none of the module's required features is excluded. The
`actor` layer is the exception to the library-mode rule: it ships exactly to
backends whose concurrency is `actors` (and that have a heap), so `mini`,
`hdl` and `c` never receive `stdlib/actor/`.
`tests/stdlib_profiles.rs` derives these ship sets and fails closed on:

- a stdlib file missing from, or extra in, `modules.tsv`;
- a layer that disagrees with `contracts/library-layers-v1.json`;
- a feature that the source uses but the tags omit, or the reverse. This
  covers classes, `mtd (mut self ...)` receivers, `extension mtd`, `throws`, imports,
  quantity declarations, refinement aliases, function parameters, and integer literals above
  2^53 (`int64_exact`, which matters for double-backed JS numbers);
- a backend list that differs from the 15 reviewed profiles;
- a backend without actors that does not exclude `actor_runtime` and
  `hot_code_loading`;
- a module outside `stdlib/actor/` that requires `actor_runtime` or
  `hot_code_loading`;
- a shipped module whose import the same backend does not ship.

Features: `classes`, `mutable_receivers`, `exceptions`, `module_imports`,
`quantity_declarations`, `refinement_types`, `int64_exact`,
`collections_closures`, `extension_methods`, `function_values`, `hot_code_loading`, `actor_runtime`.

`function_values` means that a function takes another function as an argument and
only calls it. Nothing is stored, so a `core` unit may need it. `collections_closures`
is for units that use heap collections or keep functions that capture values; a `core`
unit cannot.

Every `outcome` is `NOT_EXECUTED`. The rows declare intent. They are not
compile or guest evidence, which comes from each compiler's own gates and
atto-platform-conformance.

```sh
rustc --edition=2021 --test -D warnings tests/stdlib_profiles.rs -o /tmp/stdlib-profiles
/tmp/stdlib-profiles
```

## Integration with the expanded shared catalog

The profile table covers all canonical sources (72 at the December 12 integration snapshot including the shared borrow-range predicates; `core/shard_route.atto` added December 25 as actors,distributed; `core/{cell,error,types}.atto` hoisted from the compilers December 26). Classes and mutable receivers include both declaration spellings used by the hoisted modules. The profile is a planned ship set, not a compiler support or execution certificate. Collection requirements remain explicit advisory tags; full semantic capability validation belongs to compiler guest testing.

## Distribution versus authority

Mini's profile never admits actor, distributed, scientific, scientific time-series,
advanced-compute or hot-deployment domains. General-purpose numeric helpers,
allocator accounting and ordinary networking are not those domains. Split mixed
modules upstream instead of shadowing them locally. Newly catalogued modules
must receive explicit reviewed domain classification. The C shared-library
profile also selects solely general-domain units, excluding unsupported
language features. Its shipping intent is broader than the initial thirteen
execution-qualified policy sources. Existing full hosted profiles retain their prior module selection.

This is a structural ship-set contract, not an implemented Mini import registry
or guest permission gate. A build may omit unused effectful providers only
when a verified transitive effect/reachability analysis proves that omission
preserves semantics and the artifact maximum authority cannot require them.
The canonical [host permission contract](https://github.com/atto-lang/atto-spec/blob/main/language/host-permissions-v1.md)
remains authoritative: build flags declare ceilings, launch flags narrow them;
parse via flags-2-env. A runtime grant never introduces an excluded module or
provider into a sealed AOT artifact. Missing grants are deny-by-default at the
actual operation, not a reason to change import resolution or pure APIs.
Scoped denials cannot be treated as whole-category absence. Preserve typed
permission failures, cleanup, and observable module initialization; unknown
or dynamic effects fail closed. Do not infer guest enforcement from this check.
