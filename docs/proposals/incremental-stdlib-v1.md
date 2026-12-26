# General-purpose incremental standard library (draft v1)

Status: design only; no implementation, test execution, or backend qualification claimed.
AI attribution: OpenAI ChatGPT GPT-6.2.
Companions: atto-spec#1064, atto-platform-conformance#2386, atto-formal-verification#142, common-source#492.

## Architecture
Incremental computation is a general-purpose model, not SQL-specific. Ordinary calls evaluate normally; explicitly owned computation handles maintain derived state across transactions. Compiler-generated full and delta paths are AOT; no interpreter, tracing GC, implicit global cache, or runtime code generation. Support both single-threaded guests and multithreaded actors.

## Proposed library units
Portable implementations belong under stdlib/std/incremental/<unit>.atto, subject to registry admission and source pinning. Names below are candidate APIs, not ratified syntax.
- delta: typed diff/apply/compose/identity; inverse only when information is retained. Reject wrong base versions, invalid edits and overflow atomically.
- version, branch: immutable snapshots, lineage, fork, diff, three-way merge with explicit conflicts; no production effects on speculative branches.
- cache: explicit owned handles, dependency tracking (including absent keys, ranges and dynamic edges), invalidation, bounded retention, instrumentation.
- relational: ZSet signed weights, checked arithmetic, map/filter/join/group/reduce/distinct, arrangements, retractions and consolidation.
- graph: edge/node deltas, reachability, shortest paths with declared weight restrictions, deterministic tie breaking, deletions and cycles.
- fixedpoint: monotone recursion over declared domains, explicit termination/convergence contract; reject unsupported recursion or return bounded failure.
- constraints: incremental constraint addition/removal, solver warm starts with compatible state, explicit unknown/timeout/unsat results.
- tensor: sparse/dense tile changes, shape and device checks, numerical equivalence policy, explicit fallback.
- distributed: partitioned state, logical epochs, deduplicated deltas, backpressure, fencing and declared consistency.
- persistence: versioned checkpoint schema, durable commit boundaries, recovery, migration and incompatible schema rejection.
- verification: full-recompute oracle, dependency completeness checks, provenance, branch isolation and resource accounting.
- std.reconciliation: pure desired-state planning separate from effectful actor application; capability checks, idempotency keys, stale-plan rejection, fencing, retry and observed-state feedback.

IncrementalMap, IncrementalTree, IncrementalGraph, IncrementalTensor, IncrementalMatrix, IncrementalTimeSeries, IncrementalConstraintSet and IncrementalValue are candidate abstractions. Prefer existing shared types and generic delta protocols over duplicate containers. Freestanding core/alloc must not depend on hosted std; portable algorithms may be factored into admitted lower-layer units.

## Transaction contract
A handle owns committed input, output, dependency set and auxiliary operator state. Begin against a version; stage updates; validate read set and epoch; publish output and dependencies atomically; abort on cancellation or conflict and reclaim candidate allocations. Equivalence is update(state(x), d).output == full(apply(x,d)) under the declared equality policy. Auxiliary state is required; output alone need not suffice. Explicit AOT full-recompute fallback must preserve semantics and report work. No universal sublinear update promise.
Structural sharing uses immutable roots and explicit ownership/lifetime management; mutable operator state is branch-local. Reclaim retired roots when no owner remains; prohibit unbounded history and cyclic ownership leaks. Budget exhaustion has a typed failure or explicitly permitted fallback. No writer may mutate shared readable views.

## Reference workload
Use a synthetic network with links, policy and health inputs. Derive routes and desired forwarding entries; fork a snapshot, remove a link, recompute affected reachability, verify no forbidden paths and required reachability, compare desired state. No real infrastructure effects. An authorized reconciliation actor may later apply a validated plan against the current epoch; branch merge alone never authorizes effects.

## Acceptance and implementation waves
P0: delta/version/handle contracts; relational operators; AOT lowering; deterministic transaction tests; negative effect and ownership tests.
P1: persistent structures, graph and fixed-point algorithms, branching/merge, durable recovery and synthetic network controller.
P2: distributed execution, tensors, constraints, migration and optimization.
For every operator test inserts, deletes, duplicates, no-op, conflicting updates, overflow, cancellation and randomized deterministic delta sequences against full recomputation. For graph tests include disconnected components, alternate paths, cycles, deletions and whole-graph invalidation. For branches test sibling isolation, conflicting merge, shared root retirement and stale plan denial. For recovery test crash before/after publish, replay deduplication, incompatible checkpoints and resource reclamation. Measure touched nodes, full recompute count, retained bytes and latency; do not equate host tests with guest execution.
Each backend must pin source and tree via vendor/atto-stdlib/lock.json, register imports and capabilities, and report exact-head executable positive/negative evidence per target and threading profile. Unsupported features fail closed. No parity claims until executed.

## Overlap routing
Extend #492 rather than create a competing IR PR. #494 transaction lifecycle is already referenced by #492; retain its unique requirements and resolve remaining overlap before merge. #472 owns workspace graph/index/search APIs: reuse compatible graph traversal and access controls; no duplicate public graph namespace without review. #173/#175 concern compiler-query invalidation and compact fingerprints; reuse validated concepts without conflating compiler cache identity with guest runtime state. #180 supplies package-qualified declaration identity concepts. These are preliminary dispositions from PR metadata; full diff and exact-head test audit remains required before promotion/merge.
