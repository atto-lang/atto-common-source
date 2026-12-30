# Propose std.vault, std.blob and std.snapshot for durable workspaces

Draft proposal · NOT_EXECUTED · No implementation or backend support claimed.

## Proposed operations

| Unit | Operations | Result and lifetime |
| --- | --- | --- |
| `std.vault` | `open`, `read_at`, `begin_write`, `commit`, `lookup_commit` | A scoped handle, owned values and a durable revision receipt |
| `std.blob` | `put_stream`, `open_reader`, `verify` | An immutable BlobId with algorithm, digest and length |
| `std.snapshot` | `capture`, `validate`, `restore`, `release` | A pinned SnapshotId and explicit restore outcome |

## Publication protocol

1. Bind a writer to workspace identity, expected revision and operation ID. Preserve object IDs across file renames. Treat externally edited Markdown as candidate input. Validate paths, metadata and schema before admission.
2. Stream bytes with bounded buffers. Verify the declared size and digest before making a blob reachable. Recheck scope when opening a reader. Knowing a digest grants no read access.
3. Publish the new manifest, references and operation receipt in one durable conditional commit. The same ID and payload recover the receipt. Reject ID reuse with different content. A stale base returns a conflict without changing the head.
4. Release the writer on every exit. Cancellation before publication aborts staging. After an uncertain reply use lookup_commit. Retain payloads reachable from current heads, reader pins, pending writes or retained snapshots.

## Restore example

Capture revision 8, edit to 9, then restore 8 against expected head 9. Publish the old contents as revision 10, preserving history. If another writer reached 10 first, return a conflict. Reject missing blobs, unknown versions, oversized decoded lengths and incompatible schemas before publishing any object. Migration builds a separate validated candidate using precompiled codecs. Never serialize raw pointers, live handles or grants.

Test power loss on both sides of publication, a corrupt final chunk, concurrent release and restore, and an expired receipt. An expired receipt gives an indeterminate outcome and requires reconciliation.

## Integration

Follow [shared source pinning](SHARED_STDLIB.md). Portable units belong under `stdlib/`. Backends own host adapters and capability admission. Use statically selected codecs, bounded allocation and explicit cleanup. Suspending operations must release resources on cancellation in single-threaded and multithreaded guest modes.

## Typed API review

The following are interface descriptions. Exact declarations await registry and syntax review.

| Operation | Inputs | Successful result | Failure examples |
| --- | --- | --- | --- |
| open | Workspace locator, access capability, byte limits | Scoped Vault | Access denied, unsupported format |
| read_at | Vault, TypedKey<T>, revision | Owned T with object revision | Missing, wrong schema, migration required |
| begin_write | Vault, base revision, operation ID | Exclusive Writer | Busy, stale base |
| put | Writer, TypedKey<T>, owned T | Staged update | Wrong workspace, quota exceeded |
| commit | Consumed Writer | Revision and receipt | Conflict, indeterminate outcome |
| abort | Consumed Writer | Released staging | Already consumed is invalid |

Writer ownership transfers exactly once into commit or abort. Stage owned values before any suspension. The caller retains no borrow into the store across a wait. An abandoned writer schedules cleanup without publishing. Keep operation IDs outside the writer so lookup remains possible after cancellation.

Check a Note key against Task bytes of the same size, then repeat with a revoked capability. Require a schema error in the first case and denial before metadata disclosure in the second.

## Bound pins, staging and reclamation

Reserve before reading a declared length. Check decoded bytes, chunk count, nesting and expansion independently of compressed size. A write must fit its worst simultaneous source, destination, codec scratch and manifest buffers. Stream larger inputs in bounded chunks. Fail before staging if even one chunk exceeds the available budget.

A reader holds a generation-tagged pin. Limit pins by bytes, count and duration. Expiration blocks renewal and requests cancellation. Physical reclamation still waits for confirmed reader exit. Durable snapshot retention ends only by explicit policy. Compute reachability from retained manifests, snapshots, staging leases, in-flight transfers and pinned generations. Recheck roots under a deletion fence before reclaiming a candidate. Use a bounded resumable scan with a persisted cursor. Race a new pin against final deletion and require one winner.

For an uncertain commit, retain a durable operation marker through the retry horizon. A crashed writer's staging lease must be fenced before cleanup. Verify that reusing an old release token cannot free a newer generation.
