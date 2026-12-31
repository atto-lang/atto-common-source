# Bounded native relational reference (host evidence only)

Recovered exact locally executed sources from the owner-identity package. Fixed-capacity table, sorted composite index, move-only pointer-free cursors, stable row IDs and a process-local monotone owner issuer. Synchronous single-owner table operations; only ID issuance is concurrent. Tokens are logical records, not unforgeable capabilities. Pointer/count batch input requires valid caller-owned memory. The reference is not a production Atto module, a proof of borrow lowering, cross-process owner uniqueness, distributed durability or process zero-GC. Capacity-dependent stack copies require budget qualification. No change to the canonical guest source registry.

Local owner tests rerun on Clang ASan/UBSan and GCC O2: each 32,768 unique IDs, 4,096 same-address incarnations, 12,288 stale rejections, reduced ceiling-seven saturation (7 successful, 249 rejected), 1,000 further rejections. Earlier executed cursor and SQLite suites are recovered byte-for-byte. New CI remains NOT_EXECUTED pending actual runner receipts.

Source pins:
- fixed_index.hpp: `d1d7bef01237de232d3656fccd0a74d834f8f2dd`
- verify_owner.cpp: `14329ff7d6fffeeb3eb7ca63864eb147d569a39e`
- verify_cursor.cpp: `ca558597ccbf280cff1a1c223cb1474ab52d0a64`
- verify_sqlite.cpp: `04a2fc90153963a8fd304d322f980ddc6ea61bbe`
- compile_only.cpp: `fbed938a26014e0382e56089838ca776eb00ea34`

## Capacity-64 storage and compiler frame budget

Exact header blob d1d7bef01237de232d3656fccd0a74d834f8f2dd locally compiled with Clang and GCC O2, freestanding, no RTTI/exceptions, stack usage reports enabled. Static layout assertions: 24-byte Key, 3096-byte State for N=64, Table <=3200, Cursor <=48, Result <=544. Clang: 8 reported frames, maximum 3240 bytes, sum 3856, no dynamic frames. GCC: 6 frames, maximum 3144, sum 4160, one bounded dynamic frame. Gate limits individual reports to 3584 and sum to 4608; rejects unbounded/unknown frames and external symbols except memcpy/memset/memmove. Reports are not whole-stack bounds (external callees, caller frames, recursion, ABI and target differences not proved). Local Z3 4.13.3.0: 3 UNSAT and 2 SAT on the modeled layout admission equation bytes=24+48*N, not a C++ ABI proof. Locally tested blobs: stack_budget.cpp bc1930b2748b07f79b081fb92e4d742929e8815b, check_stack.py b0d4e5eb5aaa4712872ff0ff01c784db1798ee9f, layout SMT f8450b5403f4dea7f25d6bbecd8d18f11fd7d6a0. Hosted CI pending.
