# Selective core diagnostics: candidate trace contract

This extends the instrumentation draft, not the application telemetry API. No compiler/backend implementation is asserted.

## Build and activation
- Resolve includes/excludes against canonical project-relative source paths, stable callable IDs and original source spans before optimization. Native runtime sources use a separately declared source root and compiler adapter. Exclude wins; no traversal, symlink escape or ambient filesystem scanning. Fail explicitly on unsupported selectors or a requested scope with no sites.
- Build selection is an upper bound: a stripped binary cannot activate missing sites. Operator policy may narrow by actor incarnation, task, site or event kind; it cannot expand compiled coverage or grant export permission. Default off.
- Optional granularity: semantic runtime events, function edges, basic blocks, IR operations, synchronization operations and target-native instructions or VM opcodes. Report unsupported combinations, never silently downgrade. Native instruction tracing is an opt-in debug profile, not arbitrary executable-page rewriting or a hard real-time guarantee.
- Stable semantic IDs and exact source/build identity accompany the site map; machine locations are target/build specific. Optimizer-inlined and duplicated sites carry explicit origin identities. Exclude recorder internals from automatic instrumentation.

## Critical trace admission
The shared logical event vocabulary is request/acquire/release for read and write, with actor incarnation, task, critical-region identity, acquisition ticket and monotonic per-shard sequence. Acquisition/release correspond to actual synchronization linearization points; a wall-clock sort is insufficient. A backend must supply a justified ordering or causal witness. Do not introduce a global ordering lock merely to trace.
Use bounded preallocated shard storage and a nonblocking recording path; loss or incomplete snapshots are explicit. No raw guest object references, payloads or secrets by default. Disabled probes do not read clocks or allocate. Collector failure must not change lock ownership, actor outcomes or CONTROL delivery.
 
## Evidence and model scope
Run `node --test tests/critical-trace-model-v1.test.mjs`. Node 22.16.0 local run on blob `8a80bbef388d0dfed41d833802101682d3b6e715`: 198 reachable states, 474 edges, 5/5 tests, 3/3 admission mutants detected. Two read and two write participants each perform one request/acquire/release on a single region. The model uses a supplied total linearization order, not production event collection, actual lock implementation, weak memory, cancellation, reentrancy, repeated acquisitions or starvation freedom. It rejects incomplete or malformed evidence. This is source-free model evidence only.

## Backend qualification gates
All Java, LLVM, Forge, .NET, Wasm, Cranelift, Rust, JS, HDL and embedded implementation profiles remain NOT_VERIFIED for this contract. A backend must demonstrate compiled selected and excluded source sites, actual critical events including overlapping readers and blocked writers, trace loss accounting, baseline/instrumented outcome equivalence, and negative mutation controls on exact compiler/runtime/guest identities. Record toolchain, profile, source tree and actual runner receipts; do not infer guest parity from the reference model. AOT and instruction-level capabilities require separate target-specific evidence.
