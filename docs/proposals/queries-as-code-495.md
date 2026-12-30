# Proposed shared query IR
Represent QueryId, SnapshotId, BranchId, AuthScope, ReadPoint, ReadRange, ReadPredicate, DependencySet, QueryResult and DeltaPlan as typed IR concepts.
Lower tracked reads explicitly; validate transitive effects before lowering. Cache keys include function version, canonical arguments, branch and authorization scope. Validate dependency versions before reuse.
Execution protocol: acquire snapshot lease; evaluate with fresh read set; validate versions; atomically publish result and replace dependencies; release old leases. On failure retain no partial result.
OCC validates point/range/predicate reads and writes atomically with commit. Delta plans require equivalence to full evaluation; otherwise use full recomputation.
Use bounded queues, explicit ownership and deterministic release on cancellation, eviction and actor termination. No tracing GC or interpreter dependency.

Tracking issue: #495
AI-assisted: GPT-6.2.
