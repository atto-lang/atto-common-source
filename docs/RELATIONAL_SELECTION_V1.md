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
actor-owned byte-per-row selection vector to alloc (existing sealed ByteRegion
dependency), and an allocation-free count consumer to std. These are candidate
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
3 rejection controls. SMT-LIB obligations expect UNSAT/SAT;
solver execution is required separately. All guest execution is NOT_EXECUTED.
Backend owners: Java, Rust, LLVM, .NET, Cranelift, JS, Wasm, Forge, Wasmtime;
also self-hosted Atto, HDL and realtime where supported. Each backend requires
exact-head real positive/negative guest receipts, never simulated byte parity.
