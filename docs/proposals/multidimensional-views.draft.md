# Borrow-checked multidimensional views and layout policies

Status: draft, NOT_EXECUTED.

Inspired by C++23 mdspan (https://www.open-std.org/jtc1/sc22/WG21/docs/papers/2022/p0009r15.html). Core fixed/dynamic extents with borrowed backing, row/column-major and strided mappings, checked offset arithmetic, zero extents, subviews, unique mutable mapping or explicit alias-safe access. Alloc owns dynamic backing; no implicit allocations in core. Tests: scalar indexing oracle, overlapping mutable views rejected, lifetime escape, overflow, transpose and empty dimensions.

## Acceptance gates
- Reconcile existing spec and APIs; no duplicate mechanisms.
- Define target availability and negative diagnostics.
- Add independent reference tests and bounded formal models where applicable.
- Record actual compiler and guest evidence separately.

Tracking: https://github.com/atto-lang/atto-common-source/issues/453
