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
