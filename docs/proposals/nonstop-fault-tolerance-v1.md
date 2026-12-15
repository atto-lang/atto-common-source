# Replication, quorum and actor takeover contract v1

**Status:** proposed distributed-protocol contract. This document is not a Raft implementation or backend certification.

## Ownership boundaries

- Logical actor identity, incarnation and consistency profiles are normative in the merged [atto-spec #575](https://github.com/atto-lang/atto-spec/pull/575).
- Mailbox admission, delivery leases and acknowledgement are normative in the merged [atto-common-source #284](https://github.com/atto-lang/atto-common-source/pull/284).
- External activation and lost-wakeup semantics are normative in the merged [atto-spec #574](https://github.com/atto-lang/atto-spec/pull/574).
- Local durable storage, journal and receipts/outbox adapters remain in [atto-durable-objects.atto #9](https://github.com/atto-lang/atto-durable-objects.atto/pull/9) and related work.
- Replicated durable actor state design is tracked separately in [atto-durable-objects.atto #16](https://github.com/atto-lang/atto-durable-objects.atto/pull/16).
- Finite election/quorum/prefix/fencing reference checks are in the merged [atto-formal-verification #3](https://github.com/atto-lang/atto-formal-verification/pull/3).

This contract owns only replication authority, election, quorum commit, recovery prefix, membership transition and takeover fencing. It must not redefine actor IDs, mailbox delivery IDs, checkpoint schemas or continuation formats.

## Identity and monotonic domains

Keep these values distinct:

- cluster identity;
- consensus group/configuration identity;
- Raft term and persisted vote;
- log index and entry term;
- actor logical identity and incarnation;
- actor ownership/fencing epoch;
- command ID and canonical payload digest;
- checkpoint identity and committed-prefix digest.

A Raft term change is not necessarily actor migration. Actor ownership may advance without treating every term as a new actor incarnation. Do not reuse sequence counters across these domains. Exhaustion or malformed values fail closed; no wraparound.

## Election and voting

The initial deployment profile is a fixed, odd-sized voting group with a majority of configured voters. Use a reviewed Raft implementation; do not create a bespoke consensus algorithm from these requirements.

A voter must durably persist the current term and its one vote for that term before replying to a vote request. A voter cannot vote twice in one term. Candidate eligibility checks the complete last-log term/index under the selected Raft rules; a stale candidate cannot win by collecting a majority of stale replicas. Only configured voting members count. Non-members, duplicate voter IDs, malformed terms and invalid candidate IDs are rejected.

A leader is authoritative only while it can establish quorum under the persisted configuration. A timeout indicates suspicion, not proof that an old leader stopped. A minority partition cannot acknowledge linearizable writes. A witness that stores no replicated data must not be counted as a durable data replica for commit safety unless a separately reviewed witness protocol proves the required intersection and durability properties.

## Replication and commit certificates

An append acknowledgement must bind at least group/configuration, term, replica identity, log index and a digest that commits to the exact log prefix. Acknowledgements for different terms, configurations or prefix digests cannot be combined into one quorum. Count each configured replica at most once.

Persist term, vote, log entries and membership configuration under a documented durable-write/fsync contract. Distinguish:
1. locally appended;
2. durably replicated;
3. committed by the selected Raft rule;
4. applied to actor state;
5. externally acknowledged to the caller.

Only step 3 may establish replicated commit; successful local append or a large index reported by a follower does not. Under Raft, do not advance commit merely from a majority for an arbitrary prior-term entry without satisfying the current-term commitment rule; subsequent committed entries may commit their preceding prefix.

## Membership changes

A transition from old membership to new membership must use joint consensus or an equivalently formally justified procedure. During the joint phase, both old and new configurations must independently satisfy their required majorities for the same term and committed prefix. Reject duplicate/empty members, non-member acknowledgements, mixed-term acknowledgements and mismatched prefix digests.

Do not change quorum sizes by independently editing configuration on each node. A voter must not apply a new configuration until the safe transition entry commits under the required old/new rules. Defer dynamic membership until crash and partition behavior at every transition phase is qualified.

## Reads and loss of quorum

A linearizable read must use ReadIndex/quorum confirmation or a rigorously specified, bounded lease protocol whose clock assumptions, fencing and expiry behavior are explicit. A stale follower read is a separately named weaker consistency API. Do not call a read linearizable merely because it comes from a node that recently believed it was leader.

When quorum is lost, replicated-linearizable writes and reads that require quorum must stop or return explicit unavailable/unknown outcomes. No silent fallback to local-only or eventual consistency.

## Recovery and committed prefix

After restart, recover only a verified committed prefix. Persist and validate commit index, log term/index continuity, configuration history and prefix digests. Reject gaps, term regression, conflicting committed entries, duplicate/foreign replica receipts and corrupt or truncated snapshots. Uncommitted suffixes may be reconciled only under the chosen Raft log-repair rules; they must not be exposed as committed actor state.

A snapshot must bind actor identity/incarnation, schema version, last included term/index, configuration, committed-prefix digest and integrity metadata. Validate all fields and size bounds before guest execution. Deduplication results and external-effect intent required to interpret the snapshot must be retained or included consistently.

## Actor takeover and sink fencing

A new execution placement receives a strictly higher actor ownership epoch from the authoritative coordinator after the new owner has the required committed state. It installs and verifies the committed snapshot/log suffix before it is activated for writes. A former owner may still be alive after a lease expiry or network partition; physical process termination is not the safety mechanism.

Every authoritative state mutation, mailbox acknowledgement, lease renewal and effect settlement validates the current actor ownership epoch and incarnation at the sink's atomic commit point. Checking the epoch in the caller and writing later is vulnerable to a time-of-check/time-of-use race. Term and actor ownership epoch are separate inputs to their respective checks.

## Command identity and effects

Retries retain the same scoped command ID. Deduplication binds tenant, cluster, namespace, actor ID, incarnation, command ID and canonical payload digest. Reuse with a different payload is a conflict. Dedup result and state transition must commit atomically and survive restart/compaction for the declared retention horizon. Outside that horizon, return outcome-unknown/expired-retry; do not replay blindly.

External effects use a transactional outbox and idempotent receiver or explicit reconciliation/compensation. A committed Raft entry does not prove an arbitrary third-party effect occurred exactly once.

## Acceptance and evidence

Required adversarial cases:
- crash between persisting term/vote and sending the vote response;
- two candidates compete in one term; stale-log candidate rejected;
- old leader attempts a write after a new term and after a new actor ownership epoch;
- minority partition attempts a write, then partition heals with reordered messages;
- duplicate/malformed/non-member vote and append acknowledgements;
- acknowledgements with mixed terms, configurations, indexes or prefix digests;
- majority in old config but not new config during joint consensus;
- crashes before/after joint-configuration commit;
- append, quorum commit, apply and reply crash points;
- restart with conflicting/uncommitted suffix, term regression or missing committed entry;
- corrupted/oversized/incompatible snapshot;
- takeover with old placement still alive and in-flight messages;
- duplicate command, payload-digest collision, retry after retention expiry;
- outbox delivery duplicate, delay, reorder and unknown external outcome.

Use linearizability histories for completed client operations, committed-prefix checks after every crash, and negative controls that remove durable-vote, log-freshness, quorum, prefix-digest or sink-fencing guards. Every backend reports passed, failed, unsupported or not_executed with exact source SHA and executed steps. Zero-step/no-runner CI is not a pass.

## Explicit non-guarantees

This contract does not implement Raft, prove an unbounded consensus theorem, provide a storage engine, establish SQL transaction refinement, define provider-specific quorum semantics, or certify any compiler backend. The finite oracle in #3 checks bounded reference predicates only; its passing output is not production failover evidence.
