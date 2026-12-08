# Bounded native relational reference (host evidence only)

Recovered exact locally executed sources from the owner-identity package. Fixed-capacity table, sorted composite index, move-only pointer-free cursors, stable row IDs and a process-local monotone owner issuer. Synchronous single-owner table operations; only ID issuance is concurrent. Tokens are logical records, not unforgeable capabilities. Pointer/count batch input requires valid caller-owned memory. The reference is not a production Atto module, a proof of borrow lowering, cross-process owner uniqueness, distributed durability or process zero-GC. Capacity-dependent stack copies require budget qualification. No change to the canonical guest source registry.

Local owner tests rerun on Clang ASan/UBSan and GCC O2: each 32,768 unique IDs, 4,096 same-address incarnations, 12,288 stale rejections, reduced ceiling-seven saturation (7 successful, 249 rejected), 1,000 further rejections. Earlier executed cursor and SQLite suites are recovered byte-for-byte. New CI remains NOT_EXECUTED pending actual runner receipts.

Source pins:
- fixed_index.hpp: `d1d7bef01237de232d3656fccd0a74d834f8f2dd`
- verify_owner.cpp: `14329ff7d6fffeeb3eb7ca63864eb147d569a39e`
- verify_cursor.cpp: `ca558597ccbf280cff1a1c223cb1474ab52d0a64`
- verify_sqlite.cpp: `04a2fc90153963a8fd304d322f980ddc6ea61bbe`
- compile_only.cpp: `fbed938a26014e0382e56089838ca776eb00ea34`
