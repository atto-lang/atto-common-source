# TaskFuture and ActorFuture semantics v1

**Status:** cross-backend semantics alignment for roadmap item 38. Two future
types exist today with independent contracts; this document states which
semantics they share, which legitimately differ, and what a backend must show
to claim consistency. It certifies no backend.

## The two types and their owners

| Type | Contract owner | Scope |
| --- | --- | --- |
| `TaskFuture<T>` / result-only `Future<T>` | `atto-source.rs/docs/TASK_ABI_V1.md` (`atto.task.v1`); executed by the playground OresVM control loop (`atto-lang.github.io/play/src/ores-*.js`); mirrors the Java `OresScheduler` turn contract | One task started by `task { ... }`; principal type TaskFuture<T>, with a separate affine result-observation right per the [task-future control target](https://github.com/atto-lang/atto-spec/blob/main/language/task-future-control-v1.md). Scheduler-owned continuation placement. |
| `ActorFuture<T>` | `atto-source.js/docs/ACTOR_FUTURE_V1.md` (v1, AOT slice) | **One terminal actor response**, actor-incarnation-scoped; single-reply only in v1 |
| `await` adapter | `atto-common-source/docs/CORE_FUTURE_AWAIT_ADAPTER_V1.md` | One semantic identity (`susp fnc(Future<T>) -> T`); `std.await` re-exports, never forks |

## Shared semantics (must agree across backends)

1. **Result ownership.** An affine result receipt permits at most one terminal observation. On
   success the result moves to the awaiter once; it is not copied. TaskFuture
   get_ready() transfers only the result-observation right, retaining task
   control in the original handle; a second projection or await is rejected.
   Dropping the receipt does not detach the child.
2. **Cancellation propagates request, settles terminal.** Awaiting a future
   inside a cancellable task does not make the future uncancellable; the
   authorized cancellation is a request, not a guarantee of immediate
   interruption or physical reclamation. It follows the applicable checkpoint
   contract in `CANCELLATION_SAFETY_CONFORMANCE_V1.md` (locks, continuations,
   resource obligations). Cancellation of the *awaiter* does not silently
   cancel the *owner* unless the ownership relation says so. A previously
   committed terminal success remains successful.
3. **Incarnation fencing.** A result delivered after the owning actor
   incarnation or task generation has been replaced is stale: it must be
   rejected by generation checks, not observed as a live result
   (`ACTOR_FUTURE_V1.md` incarnation scope; actor-trace-v2 fencing).
4. **Settlement is once.** Terminal state is sticky; a second settlement, or
   settlement synthesized from admission (`send` success), is an error
   (`runtime-loop-safety-v1.md` mailman rules; `get_done()` is not admission).
5. **Failure carries a kind.** The shared target distinguishes classified failure from success. The
   JS host ActorFutureFailure codes are not proof of typed guest Result
   lowering; task failure and cancellation follow their authoritative
   guest-error contracts, rather than adopting host exception shapes.

## Legitimate differences (do not unify blindly)

- **Cardinality.** `ActorFuture<T>` v1 is single-reply per response; the task
  `Future<int>` is single-settlement per task. Multi-reply/streams are a
  later slice, not a v1 divergence.
- **Host surface.** The JS host contract (`createActorFutureHostV1`) is a
  browser playground adapter; the Rust/Wasm task ABI is a compiler export.
  Same semantics, different plumbing.

## Consistency checklist

A backend future claim is consistent when it can show:

- [ ] At most one terminal result observation per receipt; ownership transfer is a move, and control authority is distinct.
- [ ] Cancellation of owner and awaiter follow the documented relation, with
      checkpoint enforcement (not eager kill).
- [ ] Stale results after incarnation/generation replacement are rejected.
- [ ] Terminal settlement is idempotent and never synthesized from admission.
- [ ] Failure kinds are enumerated and backend-stable.
- [ ] `await` resolves through the single core adapter identity, with no
      per-module scheduler fork.
