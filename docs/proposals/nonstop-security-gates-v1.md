# Replication safety gates v1

**Status:** normative proposed gates, not implementation evidence.

1. Persist term/vote before responding; one vote per term and member.
2. Enforce log freshness and configured membership during election.
3. Never count non-members, duplicate voters or malformed certificates.
4. Commit only under the reviewed consensus algorithm's exact durable quorum rule.
5. Every acknowledgement binds the same term, configuration, index and committed-prefix digest.
6. Joint membership requires both old and new majorities for the same transition entry.
7. A data-less witness is not silently counted as a durable data replica.
8. Minority partitions cannot acknowledge linearizable writes.
9. Recover only a verified committed prefix; reject gaps, regression, corrupt snapshots and foreign replica claims.
10. Actor ownership epoch is separate from Raft term and is enforced atomically at every authoritative sink.
11. Deduplication key binds tenant, cluster, namespace, actor, incarnation, command ID and payload digest.
12. Unknown external effect outcome enters reconciliation; no blind replay.
13. Unsupported backend capabilities are reported as unsupported, not emulated with weaker guarantees.

Negative controls must remove persisted-vote ordering, one-vote-per-term, log-freshness check, voter-membership check, durable quorum, prefix-digest binding, joint quorum, committed-prefix validation, sink fencing, payload hashing and deduplication.

Evidence: merged [atto-formal-verification #3](https://github.com/atto-lang/atto-formal-verification/pull/3) contains a finite reference oracle that passed 340 bounded checks when executed on exact source blobs in the alternate-org mirror. This does not prove durable I/O, network behavior, SQL atomicity, a Raft implementation or unbounded safety/liveness.

Production gate: require a real reviewed consensus implementation, exact-head crash/partition failure injection, source/guest execution, linearizability histories, prefix recovery tests and independent formal review.
