# Runtime lifecycle unification v1

**Status:** cross-backend contract index. This document unifies *where each
runtime lifecycle contract lives*; it adds no new machinery and certifies no
backend. Where a subsystem contract is already accepted or documented, the
authoritative text stays in place and is linked here.

## Why

Roadmap item 33 asks for one coherent picture of the Atto runtime lifecycle:
control loop, OresVM, scheduler, continuations, supervisors, and mailmen.
Today the contracts exist but are distributed across `atto-spec`,
`atto-common-source`, and the per-backend source repos, with different
names for the same concept (`OresVM`, `TenantVM`, `IsolateVM`,
`OresScheduler`, carrier scheduler, supervisor control loop). This document
is the map and the naming rules, so a conformance claim in any repo can point
at exactly one owner per subsystem.

## Subsystem ownership map

| Subsystem | Authoritative contract | Location |
| --- | --- | --- |
| Control loop (turn protocol, `Done`/`Await`/`Cooperate`) | `runtime control loop v1` + owner decisions | `atto-spec/language/runtime-control-loop-v1.md`, `atto-spec/proposals/control-loop-owner-decisions-v1.md` (ACCEPTED 2026-11-29) |
| Loop safety (reactor, scheduler admission, CONTROL precedence, mailmen) | reference safety contract candidate v1 | `atto-common-source/docs/runtime-loop-safety-v1.md` |
| OresVM / tenant isolate identity and naming | tenant VM naming v1 | `TENANT_VM_NAMING_V1.md` (present in `atto-common-source`, `atto-source.{java,rs,llvm,net,cranelift,wasm,wasmtime,js}`) |
| Scheduler admission, CPU budget, affinity lanes | CPU carrier budget and soft affinity (Java host slice) | `atto-source.java/docs/CPU_CARRIER_BUDGET_AND_SOFT_AFFINITY.md` |
| Continuations (suspend/resume placement, unwind, cancel gates) | Java CPS v1; Rust owned-pending unwind; native ready-cancel gate | `atto-source.java/docs/SUSPENDS_INPLACE_CPS_JAVA_V1.md`, `atto-source.rs/docs/OWNED_PENDING_UNWIND_V1.md`, `atto-source.llvm/docs/NATIVE_CONTINUATION_READY_CANCEL_GATE.md` |
| Supervisors (CONTROL notices, restart cohorts, termination policy) | supervisor control snapshot coordinator + actor trace v2 | `atto-source.java/docs/SUPERVISOR_CONTROL_SNAPSHOT_COORDINATOR_V1.md`, `contracts/actor-trace-v2.json` |
| Mailmen / mailbox delivery | loop-safety contract "Mailmen and delivery semantics" + typed actor message contracts | `atto-common-source/docs/runtime-loop-safety-v1.md`, `atto-spec/proposals/TYPED_ACTOR_MESSAGE_CONTRACTS_V1.md` |
| Cancellation clocks (soft fairness vs hard fuel) | cooperation checkpoints v1 | `atto-spec/proposals/cooperation-checkpoints-v1.md` |

## Naming rules

1. **OresVM** is the canonical umbrella name for the hosted runtime
   (control loop + scheduler + isolate management). `TenantVM` names the
   per-tenant memory/execution cage; `IsolateVM` is the legacy C++ type
   spelling in the native prototype, not a second layer
   (`TENANT_VM_NAMING_V1.md`).
2. **Scheduler** means the carrier-thread scheduler owning bounded runnable
   queues and admission. It is distinct from the OS/NIO selector and from the
   language `select` expression; the three must not be conflated
   (`runtime-loop-safety-v1.md`, "three meanings of `select`").
3. **Continuation** placement is scheduler-owned: a suspending callable parks
   a logical continuation rather than blocking the carrier. Backend
   mechanisms (CPS transform, owned-pending unwind, native cancel gate) are
   implementations of that one contract, not competing semantics.
4. **Supervisor CONTROL** is strictly prioritized over new DATA receive dispatch and is
   fenced by incarnation; a CONTROL notice never runs guest handlers.
5. **Mailman settlement** is per exact lease/incarnation, never by unscoped
   message ID; `send` success means admission only.

## Lifecycle ordering invariant

Across all subsystems the shared ordering invariant is:

> request → admission → physical execution → terminal settlement and physical
> retirement (including cancellation drain when applicable) → resource reuse.

Rejected admission retains the sender's ownership and does not create a running
turn. Normal completion need not enter cancellation drain. Logical terminal
settlement is not evidence of physical retirement.

A cancellation *request* is not retirement; retirement is not reuse. Worker
slots, arena memory and kernel registrations are reclaimed only after
physical quiescence of their owning operations; claimed locks remain exclusive
until lexical cleanup or proven physical retirement, never foreign-thread unlock (roadmap item 35; see
`runtime-loop-safety-v1.md` "Never reclaim arena/stack memory before physical
quiescence" and `atto-source.java` #3495 reclamation-gated-on-drain).

## Conformance pointers

- Loop safety oracle: `runtime-loop-safety-v1.md` model tests.
- Control-loop owner decisions: accepted resolutions with per-item code
  follow-ups in `control-loop-owner-decisions-v1.md`.
- Per-backend lifecycle oracles: `atto-source.wasmtime` #72 (physical
  lifecycle), #6 (tenant lifecycle and generation fencing).
