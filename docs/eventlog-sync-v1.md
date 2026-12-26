# Propose std.eventlog and std.sync for replay and peer replication

Draft proposal · NOT_EXECUTED · No implementation or backend support claimed.

## Distinct positions

A StreamPosition belongs to one domain stream. A SyncCursor belongs to one workspace, peer, direction, filter and protocol version. A vault revision belongs to one local history. Reject substitutions even when numeric values coincide.

### `std.eventlog`

- `append_batch` takes a stream, expected tail, command ID and bounded ordered events. Check a prior command receipt before checking the tail. Matching retries recover the original range. Reject changed payloads under the same ID. Atomically commit the batch and receipt before success.
- `read_after` returns a bounded ordered page. `subscribe_from` applies backpressure and supports cancellation. Report retention gaps explicitly. A consumer commits its projection and last applied position together.
- Replay starts from a verified checkpoint or the beginning. Run deterministic reducers without repeating external effects. Persist effect intents with the originating transaction where supported. Ambiguous downstream outcomes require reconciliation.

### `std.sync`

Propose `exchange_changes`, `apply_page` and `resolve_conflict` alongside any existing synchronization primitives. Require explicit peer, transport and workspace capabilities. Network use is opt-in. Bound bytes, outstanding pages and retries by deadline. Persist applied IDs, accepted changes or conflict records, and cursor advancement together. Reject out-of-order gaps and mismatched cursor scope. A retained-history gap requires a validated baseline and preservation of unsent edits.

## Partition example

Peers A and B start from the same note. A deletes it while B edits offline. Preserve both the tombstone and edit in a conflict record keyed by their version IDs. Repeated delivery creates one record. Resolution must name both parents and pass current write authorization. A third concurrent edit reopens the conflict. Avoid wall-clock ordering and retain tombstones until peers acknowledge them or require a fresh baseline.

Test lost acknowledgements, reordered pages, revocation during transfer and cancellation before cursor publication. Convergence assumes eventual delivery and identical resolution decisions. No global event order is promised.

## Integration

Follow [shared source pinning](SHARED_STDLIB.md). Portable units belong under `stdlib/`. Backends own host adapters and capability admission. Use statically selected codecs, bounded allocation and explicit cleanup. Suspending operations must release resources on cancellation in single-threaded and multithreaded guest modes.

## Bound history and offline retention

Model [Temporal run rollover](https://docs.temporal.io/develop/python/workflows/continue-as-new) separately from domain-event retention. Bound active replay by bytes, events and elapsed restore time. Publish a verified baseline plus new segment and cursor before retiring old segments. Never discard the sole recoverable copy. Archives follow explicit retention policy. If an archive stalls and storage fills, refuse new appends.

[Temporal activity heartbeats](https://docs.temporal.io/encyclopedia/detecting-activity-failures) motivate small durable progress records. Keep one bounded checkpoint per attempt, use an absolute deadline and bounded retry count, and preserve the effect ID across retries. A heartbeat proves neither effect completion nor exclusive ownership.

Cap peers, conflict bytes, tombstones, pending retries, subscriptions and unacknowledged pages. Before retiring a lagging peer's history, durably advance a minimum valid cursor and require that peer to rebase unsent edits. Never silently erase unresolved conflicts. Use producer generations and sequence floors so requests older than retained receipts return an explicit expired outcome. With arbitrary opaque IDs and no freshness proof, refuse automatic retry outside the receipt horizon.

Test an offline peer exceeding retention during rollover, a lost reply after the successor commit and a consumer stuck on the oldest segment. Require bounded memory and explicit recovery or refusal.
