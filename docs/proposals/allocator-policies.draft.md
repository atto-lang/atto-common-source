# Allocator-aware containers and bounded storage policies

Status: draft, NOT_EXECUTED.

Inspired by C++ PMR, placement construction and small-buffer optimization. Audit existing arenas and ownership APIs; propose fixed capacity, monotonic and reusable pools, explicit exhaustion, allocator identity and lifetime, move behavior across allocator domains, alignment and deterministic destruction. No silent heap fallback in bounded profiles. Tests: exhaustion, partial initialization, cross-domain moves, allocation counts and cleanup.

## Acceptance gates
- Reconcile existing spec and APIs; no duplicate mechanisms.
- Define target availability and negative diagnostics.
- Add independent reference tests and bounded formal models where applicable.
- Record actual compiler and guest evidence separately.

Tracking: https://github.com/atto-lang/atto-common-source/issues/452
