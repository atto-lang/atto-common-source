# Shared freestanding Zorde primitives (candidate)

`stdlib/core/unicode.atto` decomposes the existing Zorde UTF-8 scalar scanner rules into a bounded, scalar-only transition. `stdlib/core/zorde.atto` supplies schema/byte-budget admission, exact ASCII policy and ordered completion statuses. No lists, heap objects, report allocation, host services or imports. These are source-level properties, not a verified @noalloc/@nocopy guarantee.

Adapters must start the UTF-8 state at zero, keep a stable borrowed input, pre-admit its actual byte count, feed every octet once and increment the count only on a transition to zero. An incomplete or invalid state denies. Track ASCII policy independently so malformed UTF-8 and length diagnostics retain precedence. A caller-supplied state/metric/status is ordinary data, not proof; never expose a typed constructor based on it. Counter bounds follow from byte_count and an admitted representable budget.

Policies 0..3 are admitted here; 4/5 are reserved; existing policy 6 Han remains supported in the legacy facade and must not be routed into this initial core subset. The dynamic adapter retains its existing 65,536-byte cap. An explicit core budget is a resource decision, not a type predicate.

Integration: consolidate Zorde #101 and #102 rather than merging both implementations; #101 extracts report-free status and #102 switches to the shared scanner. After native qualification, replace the legacy scanner/predicate loop with this shared transition and retire the duplicate, preserving all status and Han behavior. AttoSpec #465 owns candidate semantics. No backend selector binding, typed conversion or browser release is authorized by this change.

The layer inventory includes both units as CANDIDATE_NOT_EXECUTED. The existing eight-module canonical byte replication profile is intentionally unchanged until the new core units have independent approval and backend import/guest evidence.

Host test: node --test tests/zorde-core-primitives.test.mjs. This mechanically translates the small authored source into JS and compares scanner results to strict TextDecoder, plus every Unicode scalar and boundary/precedence checks. It is not actual Atto compiler execution. Guest and physical allocation verification remain NOT_EXECUTED.

## Executable guest qualification gate (candidate)

Build the Rust source-to-Wasm compiler from a separately pinned, authorized checkout (`cargo build --locked --release --bin attoc`). From this repository run:

```sh
ATTOC=/absolute/path/to/attoc node tests/zorde-core-guest.mjs
```

The runner concatenates the two actual checked-in core modules without editing their code and generates a scalar-only guest from the 40 pinned AttoSpec input/rule cases (22 literals and six malformed sequences against three rules), plus seven state/resource checks. It requires both a genuine compilation to Wasm and a bounded execution of the exported main in an isolated worker with zero host imports. The deliberately false expected result must return 1 in a second freshly compiled guest; a trap or compiler failure is not a passing negative control. The runner records SHA-256 of the executable compiler, both core units, source and emitted guests, and checks that the executable did not change. Operator must separately record the compiler source/tree, toolchain, target, runtime version and authenticated CI run.

This is an import-free Wasm **guest** gate, not a proof that the compiler or guest makes no physical allocations, a bare-metal native link, typed refinement construction, module-import support, or Han migration. The 65,536 boundary here tests preflight metadata, not a scan of an entire 65,536-byte input. Separate exact-target allocation-census or instrumentation and linker/relocation/runtime evidence remain required. No compiler executable is present in the authoring environment. Host mechanical translation of generated source returned 0/1 for the positive/negative guests; actual compiler and guest execution remain NOT_EXECUTED. No external source export.

## Finite automaton certificate and borrowed-view boundary

The reference automaton enumerates every Unicode scalar encoding independently using a host encoder, recording proper prefixes as nodes, completion edges back to the empty root, and absent edges as rejection. The implementation relation maps the root to state 0 and each proper-prefix node to one of states 1..7. The checker exhaustively examines every octet from every reference node, and the absorbing rejection state. It verifies: absent edge iff rejection; completion edge iff state 0; proper-prefix edge iff the successor agrees with the relation and is nonzero. At EOF only the root/state 0 accepts. A scalar count increments exactly on a completion edge.

Induction: before any byte the machines are related at the root, with zero completions. If related before the next byte, the checked transition preserves that relation or sends both machines to rejection and preserves the same completion increment. Thus for any finite octet sequence, not merely the enumerated short strings, the related machines agree on acceptance, incomplete-input rejection and scalar count. This is an inductive argument about the checked transition system and the reference trie, not a machine-code or mechanized compiler proof. The host certificate executes all 4,519,168 edges over 17,652 reference prefix nodes plus the rejection sink; five deliberate faulty implementations must be rejected.

### Proposed borrowed-view protocol

The compiler must enforce a read loan covering the exact storage, offset and extent for the entire scan. All aliases capable of mutation, reuse, resizing, publication or reclamation must be excluded while the loan is live; no callback, await, actor turn handoff or foreign mutation is admitted in the scalar loop. Validate 0 <= extent <= remaining storage via subtraction after range admission, and 0 <= extent <= resource budget before reading. Given a stable admitted extent E, after consuming i octets the counter satisfies 0 <= count <= i <= E. On each successful read, i increases by one and count increases by zero or one; since i < E before the increment, both remain representable. Empty extent is allowed when the rule admits it. Read from that same immutable view, not a second independently acquired alias. A success status has no ownership authority. An owned checked conversion must consume a stable owned input or validate the exact detached immutable snapshot it returns.

The core API intentionally remains scalar-only until the borrow checker provides a qualified view type and proof of these obligations. A mutable List reference, generation number supplied by the caller, or successful predicate is not a loan certificate. This does not introduce a forgeable trusted constructor. Target qualification must test alias mutation, stale/reclaimed views, out-of-range offsets, invalid extents, loan escape and suspension, plus exact guest allocation/copy accounting. See AttoSpec #465 and serialization #101 for integration context.
