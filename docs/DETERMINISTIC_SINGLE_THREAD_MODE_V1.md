# Deterministic Single-Thread Mode V1

Status: draft contract (roadmap item 40).
Audience: runtime implementors (OresVM, scheduler, mailmen), conformance authors,
test writers.

Companion documents:

- `atto-spec/proposals/deterministic-actor-execution-v1.md` — the test-only
  schedule controller and seeded-interleaving oracle.
- `docs/runtime-loop-safety-v1.md` — the general runtime loop, quiescence and
  reclamation rules this mode inherits.
- `TASK_ACTOR_FUTURE_SEMANTICS_V1.md` — cancellation and result-ownership rules
  that must hold identically in this mode.

## 1. Purpose

Roadmap item 40 asks for a single-threaded execution **mode** of the production
runtime — not merely a test controller — supporting:

1. deterministic scheduling,
2. embedded environments without carrier pools,
3. simpler debugging (one interleaving at a time),
4. reproducible concurrency tests against the *real* scheduler.

`deterministic-actor-execution-v1.md` specifies a test harness that injects a
schedule into an otherwise ordinary runtime. This document specifies the mode
itself: a runtime configuration in which the scheduler guarantees the
observability and determinism properties directly.

## 2. Mode selection

`AttoRuntimeConfig.singleThread: SingleThreadMode`

| Variant | Meaning |
| --- | --- |
| `Off` | Default. Carrier-pool scheduling as today. |
| `Deterministic` | Full deterministic scheduling (Section 3). One OS thread. |
| `Cooperative` | Single thread, but blocking operations may yield to the mailbox loop (embedded hosts). |

Selection sources, in precedence order: explicit builder API, environment
(`ATTO_SINGLE_THREAD=deterministic|cooperative`), then build profile
(`attoc --target embedded` implies `Cooperative`).

## 3. Deterministic scheduling guarantees

Under `Deterministic` the runtime MUST provide:

1. **Single execution context.** All actor behaviors, mailmen drains,
   supervisor reactions and continuation resumptions execute on one thread.
   No carrier pool is created; `carrierCount == 1` is observable.
2. **Total order of mailbox delivery.** Delivery order equals message-send
   order per (sender, receiver) pair; across pairs, order is fixed by the
   logical clock in Section 4.
3. **Seeded interleavings.** Given the same seed and the same program, every
   run produces the same interleaving. The seed is part of the runtime
   identity and is reported in trace receipts (see AttoTracer).
4. **Quiescence equivalence.** A run in `Deterministic` mode must satisfy the
   same quiescence and physical-retirement-before-reuse rules as
   `Off` mode; mode selection never weakens cancellation or reclamation
   guarantees.
5. **No hidden parallelism.** Work stealing, actor migration and affinity
   pinning (item 39) are inactive. Timers fire in logical-time order, not
   wall-clock order.

## 4. Logical clock

The mode maintains the virtual clock from
`deterministic-actor-execution-v1.md`:

- `now` advances only when the current task yields or blocks.
- Wall-clock reads are permitted but annotated; anything that *depends* on
  wall-clock value for observable behavior must go through the clock adapter,
  which in `Deterministic` mode is the virtual clock.
- Timer, deadline and lease semantics (including Workers leases, item 69)
  are expressed in logical time.

## 5. Cancellation and futures

Cancellation follows `TASK_ACTOR_FUTURE_SEMANTICS_V1.md` unchanged:

- Cancellation checkpoints are the only suspension points; in this mode they
  are also the only points at which the logical clock may advance.
- A cancelled `TaskFuture<T>`/`ActorFuture<T>` settles exactly once, and
  settlement order is deterministic under the mode.
- Lock release and continuation retirement obey the cancellation safety
  conformance rules (`CANCELLATION_SAFETY_CONFORMANCE_V1.md`).

## 6. Embedded environments (`Cooperative`)

`Cooperative` mode targets embedded hosts (browser, mobile, MCU-class):

- Single thread, but the host may interleave its own event loop with the
  Atto mailbox loop via the yield protocol.
- Actor heap isolation and generation fencing still apply; the mode is not a
  permission to share heaps.
- Blocking FFI must declare itself (`blocks: true`) so the host can schedule
  around it.

## 7. Conformance obligations

Each backend implementing this mode MUST ship:

1. a mode-identity field in its runtime receipt (`singleThread: off |
   deterministic | cooperative`, plus seed),
2. a seeded replay test pair: same seed ⇒ identical trace hash,
3. a cross-check against the test-controller oracle: for a corpus of
   actor programs, `Deterministic` mode traces must be a superset of the
   controller's seeded schedules,
4. evidence bound to the exact build identity (item 5) — no mode-level
   claims from stale heads.

## 8. Out of scope

- Multi-threaded determinism (deterministic *parallel* schedules) — future
  work; the logical clock is designed to extend to it.
- Real-time scheduling guarantees (item 32 profile) — `Real-time` profile may
  forbid `Deterministic` mode in qualification builds.