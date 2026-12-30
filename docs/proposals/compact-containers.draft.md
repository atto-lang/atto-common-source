# Compact and intrusive containers with checked ownership

Draft; NOT_EXECUTED.

Fixed-capacity bitsets, inline small buffers, intrusive lists with membership tokens, zero-sized field optimization where ABI permits. No implicit allocation fallback. Test capacity boundaries, duplicate membership, unlink on destruction, iterator invalidation and layout.

Preserve actor isolation and core/alloc/std layering. Mini inclusion requires explicit profile review. Record exact-head guest evidence and bounded proof assumptions.

Tracking: https://github.com/atto-lang/atto-common-source/issues/456
