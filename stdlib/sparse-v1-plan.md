# Portable sparse library implementation plan (P0, proposed)

Follow shared stdlib pinning rules. Core: CsrView, CscView, checked index and row iterators; no heap allocation. Alloc: Csr, Csc, Coo, CsrBuilder, explicit allocator and budget, typed allocation/overflow errors. Std: graph traversal and sparse arithmetic. Names provisional pending API review.

Implement checked constructors before fast traversal; validate dimensions, offsets length/start/order/end, index bounds, value length and canonical sorting/duplicates. Support structural graphs without values, empty rows, u32/u64 indices. Builder sorts deterministically and rejects duplicates by default; explicit reducer optional. Value mutation requires exclusive borrow; structure is immutable after validation. Shared views cannot outlive buffers; copy! shares readable state and copy!! deep copies. Partial allocation failure must reclaim every acquired buffer exactly once. Keep portable source under stdlib, backend adapters separate. No interpreter or guest tracing GC.

First executable slice: Rust reference oracle, then portable .atto implementation using verified current syntax, then exact-head AOT guest tests. Reconcile existing matrix and ORIE APIs. This document is not implementation evidence.
