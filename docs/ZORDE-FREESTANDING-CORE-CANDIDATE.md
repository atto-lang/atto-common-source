# Shared freestanding Zorde primitives (candidate)

`stdlib/core/unicode.atto` decomposes the existing Zorde UTF-8 scalar scanner rules into a bounded, scalar-only transition. `stdlib/core/zorde.atto` supplies schema/byte-budget admission, exact ASCII policy and ordered completion statuses. No lists, heap objects, report allocation, host services or imports. These are source-level properties, not a verified @noalloc/@nocopy guarantee.

Adapters must start the UTF-8 state at zero, keep a stable borrowed input, pre-admit its actual byte count, feed every octet once and increment the count only on a transition to zero. An incomplete or invalid state denies. Track ASCII policy independently so malformed UTF-8 and length diagnostics retain precedence. A caller-supplied state/metric/status is ordinary data, not proof; never expose a typed constructor based on it. Counter bounds follow from byte_count and an admitted representable budget.

Policies 0..3 are admitted here; 4/5 are reserved; existing policy 6 Han remains supported in the legacy facade and must not be routed into this initial core subset. The dynamic adapter retains its existing 65,536-byte cap. An explicit core budget is a resource decision, not a type predicate.

Integration: consolidate Zorde #101 and #102 rather than merging both implementations; #101 extracts report-free status and #102 switches to the shared scanner. After native qualification, replace the legacy scanner/predicate loop with this shared transition and retire the duplicate, preserving all status and Han behavior. AttoSpec #465 owns candidate semantics. No backend selector binding, typed conversion or browser release is authorized by this change.

The layer inventory includes both units as CANDIDATE_NOT_EXECUTED. The existing eight-module canonical byte replication profile is intentionally unchanged until the new core units have independent approval and backend import/guest evidence.

Host test: node --test tests/zorde-core-primitives.test.mjs. This mechanically translates the small authored source into JS and compares scanner results to strict TextDecoder, plus every Unicode scalar and boundary/precedence checks. It is not actual Atto compiler execution. Guest and physical allocation verification remain NOT_EXECUTED.
