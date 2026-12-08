# Relational selection v1 — candidate
Status: SOURCE_CANDIDATE_NOT_COMPILED. No backend is certified.

Canonical query example (proposed Table member API, not executable evidence):
```atto
const overdue = invoices
    .where(|i| -> !i.paid && i.dueDate < today);
```
The contextual lambda arrow is mandatory for this example. Do not accept the
arrowless spelling as equivalent. Existing collection filter/map/reduce in
library/ores.core/collections.atto and legacy common-source #283 are the
collection foundation; do not create a competing callback ABI.

This increment adds allocation-free ordinal/count admission to core, an
actor-owned byte-per-row selection vector to alloc (sealed OwnedBytes
boundary, as used by ByteRegion; no alloc-to-alloc dependency), and an allocation-free count consumer to std. These are candidate
sources outside the previously pinned canonical byte registry until guest
qualification and inventory review. No generic Table, cursor, SQL planner,
or persisted index is implemented. Ordinals are not row identity: do not use
a mask against a different snapshot, generation, or actor; future table binding
must enforce that invariant. No mutation or suspension during count. No ambient
allocation outside the sealed allocator. Bound count by signed i64.

Next: bind snapshot identity, implement borrowed typed cursor and stable filter
over existing combinators, negative borrow/effect and allocation-budget guests,
then equivalence of indexed and scan selection (duplicates/order/nulls).
Coordinate with shared SQLite #289; this patch does not introduce a database ABI.

Evidence: bounded host reference checks 8191 mask states,
90114 transitions, 125 boundary tuples and
3 rejection controls. Initial SMT-LIB obligations extended below. All guest execution is NOT_EXECUTED.
Backend owners: Java, Rust, LLVM, .NET, Cranelift, JS, Wasm, Forge, Wasmtime;
also self-hosted Atto, HDL and realtime where supported. Each backend requires
exact-head real positive/negative guest receipts, never simulated byte parity.

## Hardening increment

- Alloc imports only core; storage remains private and actor-owned by the proposed sealed allocator.
- Negative lengths and noncanonical bytes (2..255) fail closed. No raw handles are exposed.
- The synthetic index model admits only immutable, exact-snapshot-bound handles,
  uses binary search on a sorted index, then restores input ordinal order.
  Duplicate keys are retained; null keys are excluded from the explicit inclusive
  integer range profile. This is NOT SQL three-valued logic in general, nor a
  production index or proof of snapshot authority in the Atto source.
- Host model: 5461 row vectors, 136525 range/scan comparisons,
  256 flag cases and 5 targeted controls.
- Solver: Z3 4.13.3.0 executed the five independent queries locally (3 UNSAT, 2 SAT);
  SHA-256 of SMT-LIB text: 1da0f8f11afe70e1814b70d0a82c93dbde797c80f8094c3626d174bfa601bd95.
  These are arithmetic/flag obligations only, not a proof of compiler lowering.
- Keep all backend guest cells NOT_EXECUTED until real guest receipts exist.
  The next source-level milestone remains snapshot capability binding and
  borrowed typed cursor; never substitute caller-supplied integer identity.

The three source candidates are now registered in the full structural layer inventory (20 entries); the narrower canonical-byte registry remains unchanged. A shared scalar guest candidate and 12-target NOT_EXECUTED matrix are in conformance/relational/. This is a new guest target, not an execution claim.
