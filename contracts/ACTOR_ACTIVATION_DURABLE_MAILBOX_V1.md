# Actor activation and durable mailbox contract v1

**Status:** Proposed shared contract; no backend is certified by this document alone.

This file defines cross-backend mailbox admission, external activation and delivery requirements when actor execution is absent. It composes with the canonical distributed-state semantics in [atto-spec #575](https://github.com/atto-lang/atto-spec/pull/575). It does not redefine logical identity, consistency modes, replication/election or continuation serialization.

## Contract ownership boundaries

- **Logical identity, incarnation and consistency:** [atto-spec #575](https://github.com/atto-lang/atto-spec/pull/575).
- **External wakeup and lost-wakeup protocol:** [atto-spec #574](https://github.com/atto-lang/atto-spec/pull/574).
- **Mailbox admission, delivery leases and acknowledgement:** this contract.
- **Replication and takeover:** [atto-common-source #285](https://github.com/atto-lang/atto-common-source/pull/285) and [atto-durable-objects.atto #16](https://github.com/atto-lang/atto-durable-objects.atto/pull/16).
- **Durable continuation and uncertain external effects:** [atto-spec #543](https://github.com/atto-lang/atto-spec/pull/543).
- **Bounded activation-obligation model:** [atto-formal-verification #4](https://github.com/atto-lang/atto-formal-verification/pull/4); quorum and sink-fencing model: [#3](https://github.com/atto-lang/atto-formal-verification/pull/3).

The IDs below are protocol references. Their canonical encoding, namespace and incarnation semantics are owned by #575; this contract must not create a second identity scheme.

## Contract entities

| Entity | Meaning | Authority |
|---|---|---|
| LogicalActorId | Opaque reference to the actor identity defined by #575 | Actor registry |
| MessageId | Stable unique identity for an immutable accepted payload | Mailbox |
| ActivationHint | Best-effort indication that work may exist | Non-authoritative |
| ActivationEpoch | Monotonic generation for the current execution placement | Lease/authority coordinator |
| ExecutionLease | Temporary authority for one placement/epoch to participate in actor commits | Lease/authority coordinator |
| DeliveryLease | Temporary right to process a message or bounded batch | Mailbox |
| CheckpointId | Opaque reference governed by the durable-continuation contract | Checkpoint store |
| EffectReceipt | Opaque receipt governed by the uncertain-effect contract | Effect ledger |

IDs, epochs and lease receipts are protocol values, not process-local object identities or raw pointers.

## Normative invariants

1. **Mailbox authority:** mailbox state, not a wake notification or local cache, determines whether work is pending.
2. **No execution assumption:** no progress is attributed to a suspended/nonexistent process. Only an external adapter or live worker may detect work and request activation.
3. **No lost wakeup:** enqueue and transition-to-idle/register-interest must be linearizable or backed by a durable pending obligation plus reconciliation.
4. **Single current placement owner:** at most one execution placement/epoch is authoritative for a logical actor incarnation at a time. This does not require one receive/turn at a time: admitted concurrency within the current placement follows the actor execution class and its state-access contract.
5. **Fencing:** all actor state publication, ack, renew and effect settlement operations validate the current placement epoch at the authoritative commit point.
6. **Lease expiry is not termination:** old workers may still run; stale epochs must be rejected even if old processes have not exited.
7. **Hint coalescing:** duplicate activation hints are safe; multiple hints may map to one activation and one bounded batch.
8. **At-least-once baseline:** redelivery is permitted. Exactly-once execution is not implied.
9. **Safe acknowledgement:** an ack follows durable application-state publication and required effect receipts. Unknown external outcomes enter reconciliation, not blind replay.
10. **Bounded admission:** mailbox depth, active placements, admitted turns, batch size, leases, retries, checkpoint bytes and per-tenant concurrency have explicit limits.
11. **Fail-closed restore:** invalid, corrupt, incompatible or over-budget checkpoints cannot execute guest code. Checkpoint encoding/version rules are defined by the continuation contract, not this mailbox contract.
12. **No silent downgrade:** unsupported durability, ordering, fencing or persistence capabilities must be rejected or reported as unsupported.

## Reference transitions

- `enqueue(message)`: durably appends a message and causes durable activation intent to exist before returning success.
- `request_activation(actor_id, hint)`: best-effort, idempotent request; does not grant execution rights.
- `acquire_execution(actor_id, expected_incarnation)`: atomically issues a newer placement epoch and bounded lease, or returns busy/not-found/stopped. Renewal is distinct from takeover and cannot revive a superseded epoch.
- `pull(actor_id, epoch, limit)`: returns a bounded delivery lease only if the epoch is current and capacity is admitted.
- `ack(actor_id, epoch, delivery_lease, receipt)`: atomically validates epoch and delivery lease and records terminal disposition after the required commit boundary.
- `renew(actor_id, epoch, lease)`: succeeds only for the current placement and before policy expiry.
- `suspend(actor_id, epoch, checkpoint?)`: commits required state/checkpoint and returns the placement to an inactive state only if no uncommitted turn/effect is being discarded.
- `release_or_expire(delivery_lease)`: makes unacknowledged messages eligible for retry according to policy.
- `reconcile(actor_id)`: derives activation need from authoritative mailbox and activation obligation, repairing missed hints.

These names describe protocol operations, not mandatory public language syntax. Multi-turn execution within one current placement remains governed by the declared actor concurrency class; a fencing epoch is not a substitute for turn-level state isolation.

## Error/result classes

Adapters should distinguish at least:
- `Busy`: another current placement owns the actor;
- `StaleEpoch`: caller's placement epoch is no longer authoritative;
- `ExpiredDelivery`: delivery lease is no longer valid;
- `Stopped`: actor cannot be normally activated;
- `IncompatibleCheckpoint`: program/schema cannot safely restore the image;
- `CapacityExceeded`: a declared budget prevents admission;
- `UnknownEffectOutcome`: external effect may have happened; reconcile by stable idempotency key;
- `UnsupportedCapability`: requested guarantee is not provided by this adapter.

Errors must not be collapsed into a generic retry that can duplicate external effects.

## Shared conformance scenarios

| Scenario | Expected result |
|---|---|
| Message arrives after actor suspends and process exits | External adapter detects durable pending work and requests activation |
| Wake hint is dropped | Reconciliation eventually discovers pending work, subject to documented liveness assumptions |
| 100 hints arrive for one idle actor | Bounded activation/admission; hints may coalesce |
| Two workers race to acquire actor | Exactly one current placement epoch is issued |
| Old worker resumes after lease expiry | All state commits, acks and renewals using old epoch are rejected |
| Message is delivered but worker crashes before ack | Message is eligible for redelivery |
| Worker commits effect then crashes before ack | Stable idempotency/reconciliation prevents blind duplicate effect |
| Ack arrives with an expired delivery lease | Rejected; message follows retry/dead-letter policy |
| Checkpoint references an unavailable program schema | Guest execution is denied; recovery/migration path is exposed |
| Active-placement or tenant budget is exhausted | Admission is bounded and backpressure is observable |
| Notification arrives but queue is empty | Activation rechecks authoritative state and returns idle |
| Actor is stopped while activation is in flight | Stop/incarnation fence wins; stale activation cannot resurrect it |
| One actor placement admits multiple turns | Turn-level access follows the declared concurrency class without treating the placement epoch as a global serial lock |

## Formal properties to model

Finite-state models should check, at minimum:

- **ExclusivePlacementOwner:** never two current execution epochs for one incarnation.
- **MonotonicEpoch:** successful ownership transfer strictly increases epoch.
- **StaleCommitDenied:** a non-current epoch cannot mutate actor state or ack.
- **MessageConservation:** each accepted message is pending, leased, acknowledged or dead-lettered; never silently lost.
- **AckAfterCommit:** a message cannot be acknowledged before required state/effect commit.
- **NoBlindUncertainRetry:** an uncertain external outcome cannot trigger an unkeyed duplicate effect.
- **NoLostWakeup:** accepted pending work retains an activation obligation and can be rediscovered under the stated fairness/reconciliation assumptions.
- **BoundedActivation:** active execution and batch admission never exceed configured budgets.
- **TurnIsolation:** multiple turns in one placement obey the selected actor concurrency/state-access contract.

For each property, include mutation tests that remove the guard and demonstrate a counterexample. Clearly state state-space bounds and environmental assumptions; bounded exploration is not an unbounded theorem. The activation model in #4 covers a finite slice of obligation/hint/epoch behavior; it does not establish all properties in this table.

## Backend qualification matrix

Each backend must publish separate results for:
- local in-process actor;
- durable mailbox with restart at a turn boundary;
- external activation / scale-to-zero;
- checkpointable continuation;
- migration with fenced ownership;
- admitted multi-turn execution under each actor concurrency class.

Use `passed`, `failed`, `unsupported` or `not_executed`. Include source tree SHA, backend/runtime version, target, provider/adapter version, exact executed test steps and logs. Zero-step/no-runner CI is `not_executed`, never pass or test failure.

## Explicit non-guarantees

This contract alone does not provide exactly-once side effects, transactional atomicity with arbitrary third-party providers, unbounded liveness, provider durability, process-memory persistence, native-stack serialization, or proof that any backend implements the protocol. Every such claim requires separate evidence.
