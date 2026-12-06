# Replication and takeover contracts

Status: proposed; not implemented or qualified.

## Scope

Define actor identity, epoch, sequence, checkpoint digest, commit index and bounded mailbox. State machine follower/candidate/leader/fenced; persist epoch before voting, enforce fencing at every external sink. Checkpoint only committed state; verify digest and schema before restore. On loss of quorum stop writes; retries retain command ID.

## Acceptance criteria

Inject partitions, delayed packets, duplicate votes, stale leader writes, corrupt snapshots and cancellation.

## Integration

Coordinate with atto-spec, atto-common-source, atto-durable-objects.atto, atto-db, atto-deploy-stack.rs, atto-formal-verification and atto-compilers-parity-testing. Preserve bounded memory, cancellation cleanup and zero-GC-capable AOT where applicable. No production guarantee until implementation and exact-head qualification.
