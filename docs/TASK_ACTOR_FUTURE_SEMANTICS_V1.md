# TaskFuture and ActorFuture semantics v1

**Status:** cross-backend semantics alignment for roadmap item 38. Two future
types exist today with independent contracts; this document states which
semantics they share, which legitimately differ, and what a backend must show
to claim consistency. It certifies no backend.

## The two types and their owners

| Type | Contract owner | Scope |
| --- | --- | --- |
| `Future<T>` (task future) | `atto-source.rs/docs/TASK_ABI_V1.md` (`atto.task.v1`); executed by the playground OresVM control loop (`atto-lang.github.io/play/src/ores-*.js`); mirrors the Java `OresScheduler` turn contract | One task started by `task { ... }`; scheduler-owned continuation placement |
| `ActorFuture<T>` | `atto-source.js/docs/ACTOR_FUTURE_V1.md` (v1, AOT slice) | **One terminal actor response**, actor-incarnation-scoped; single-reply only in v1 |
| `await` adapter | `atto-common-source/docs/CORE_FUTURE_AWAIT_ADAPTER_V1.md` | One semantic identity (`susp fnc(Future<T>) -> T`); `std.await` re-exports, never forks |

## Shared semantics (must agree across backends)

1. **Result ownership.** A future value owns exactly one settled result. The
   result moves to theawaiter once; it is not copied to waiting tasks, and a
   settled future does not outlive its owner's ability to observe it.
2. **Cancellation propagates request, settles terminal.** Awaiting a future
   inside a cancellable task does not make the future uncancellable; the
   cancellation reaches the owned task/actor turn through the same checkpoint
   contract as `CANCELLATION_SAFETY_CONFORMANCE_V1.md` (locks, continuations,
   resource obligations). Cancellation of the *awaiter* does not silently
   cancel the *owner* unless the ownership relation says so.
3. **Incarnation fencing.** A result delivered after the owning actor
   incarnation or task generation has been replaced is stale: it must be
   rejected by generation checks, not observed as a live result
   (`ACTOR_FUTURE_V1.md` incarnation scope; actor-trace-v2 fencing).
4. **Settlement is once.** Terminal state is sticky; a second settlement, or
   settlement synthesized from admission (`send` success), is an error
   (`runtime-loop-safety-v1.md` mailman rules; `get_done()` is not admission).
5. **Failure carries a kind.** Failure is a classified value, not an untyped
   trap: `ActorFutureFailure` codes today; task futures must converge on the
   same classified-failure shape before cross-backend claims.

## Legitimate differences (do not unify blindly)

- **Cardinality.** `ActorFuture<T>` v1 is single-reply per response; the task
  `Future<int>` is single-settlement per task. Multi-reply/streams are a
  later slice, not a v1 divergence.
- **Host surface.** The JS host contract (`createActorFutureHostV1`) is a
  browser playground adapter; the Rust/Wasm task ABI is a compiler export.
  Same semantics, different plumbing.

## Consistency checklist

A backend future claim is consistent when it can show:

- [ ] One settled result per future; ownership transfer to theawaiter is a move.
- [ ] Cancellation of owner and awaiter follow the documented relation, with
      checkpoint enforcement (not eager kill).
- [ ] Stale results after incarnation/generation replacement are rejected.
- [ ] Terminal settlement is idempotent and never synthesized from admission.
- [ ] Failure kinds are enumerated and backend-stable.
- [ ] `await` resolves through the single core adapter identity, with no
      per-module scheduler fork.