# Flat collections and borrowed buffer streams

Draft; NOT_EXECUTED.

C++ flat_map, inplace_vector and spanstream inspiration. Reuse existing collection and channel APIs; specify capacity, ordering, duplicate keys, borrowed buffer lifetime and explicit exhaustion. Test allocation counts, aliasing, invalidation and reference equivalence.

Require explicit profile support, positive and negative fixtures and exact-head evidence. No new syntax approved.

Tracking: https://github.com/atto-lang/atto-common-source/issues/464
