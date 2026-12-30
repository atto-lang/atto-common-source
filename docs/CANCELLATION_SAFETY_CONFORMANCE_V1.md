# Cancellation safety conformance v1

**Status:** cross-backend conformance checklist for roadmap item 34. The
per-mechanism contracts already exist and stay authoritative; this checklist
names the three obligations every cancellation must settle and points at the
existing evidence for each. It certifies no backend by itself.

## The three cancellation obligations

A cancellation observed at a legal checkpoint (soft fairness poll or hard-fuel
boundary, per `cooperation-checkpoints-v1.md`) must account for **all three**.
Progress requires the admitted bounded-work, cleanup and host-revocation
assumptions; an uncooperative foreign call is not certified by a counter.

| # | Obligation | Meaning | Existing contract / evidence |
| --- | --- | --- | --- |
| 1 | **Releases locks** | A claimed guard remains exclusive until lexical cleanup or proven physical retirement; a checkpoint may unwind safely, never transfer a live guard to an observer. Apply the existing cleanup rules; recover does not intercept an actor panic. | `atto-source.java/docs/TASK_CANCEL_DEFER_RECOVER_LOCKS_V1.md` (lock-guard lowering, defer/recover ordering) |
| 2 | **Retires continuations** | Parked and resumed continuations reach a terminal state; no continuation is reused after cancellation; hook identities do not wrap or collide. | `atto-source.rs/docs/OWNED_PENDING_UNWIND_V1.md`; `atto-source.llvm/docs/NATIVE_CONTINUATION_READY_CANCEL_GATE.md`; `atto-source.llvm` #1615 (nonwrapping per-task cancellation hook identities); `atto-source.java` #2181 |
| 3 | **Settles resource obligations** | Mailbox admissions, kernel registrations, I/O/FFI leases, arena memory and worker slots are reclaimed only after physical quiescence — the cancellation *request* alone authorizes none of them. | `atto-common-source/docs/runtime-loop-safety-v1.md` (quiescence-before-reclaim); `atto-source.java` #3495 (reclamation gated on terminal cancellation drain), #3422/#3401 (retirement fences); `atto-source.wasmtime` #72 (physical lifecycle oracle) |

## Latch and idempotence rules

1. Cancellation latches: once requested, it is not un-cancellable, and
   repeated cancel signals are idempotent. First-reason stability is required
   when competing cancellation lanes race (`atto-source.java` #3422). A separately authorized STOP-to-PANIC escalation preserves the stronger supervisor reason; do not confuse it with replacing the first cancellation reason.
2. Cancellation during pending cleanup must not discard resource identity
   (`atto-borrow-checker.rs` #114; #117 verifies generation identity across
   the cancel/cleanup lifecycle).
3. A cancellation between bounded work units denies admission of the next
   untrusted unit or proves an independent host revocation bound
   (`cooperation-checkpoints-v1.md`, hard-boundary clock).

## Checklist for a backend cancellation claim

A backend may claim cancellation safety only with evidence for each row:

- [ ] Every reachable post-optimization unbounded cycle is metered; hard untrusted work admission checks or reserves fuel before each unit, and continuation resumes validate cancellation.
- [ ] Held locks at cancel time are enumerated and provably released (no cross-thread unlock).
- [ ] Every parked continuation has a terminal state; reuse-after-cancel is rejected by generation/incarnation fencing.
- [ ] Resource reclamation is gated on physical retirement, not on the cancel request (drain fence).
- [ ] Competing cancel reasons resolve deterministically (first-reason stability under race).
- [ ] Cancellation is observable in traces with the soft/hard clock distinction preserved.

## Non-goals

- This checklist does not define new cancellation APIs; the task ABI
  (`atto-source.rs/docs/TASK_ABI_V1.md`) and actor reply protocol own those.
- It does not upgrade `cooperation-checkpoints-v1.md` from PROPOSED.
