# Durable checkpoint prototype (host-only)

Standalone Rust crate. Run from this directory:

```sh
cargo test --manifest-path Cargo.toml
```

## Implemented prototype surfaces

- SHA-256 immutable chunks, atomic no-clobber publication, POSIX file and directory sync, integrity checks, and fixed-size incremental snapshots.
- Versioned ATCP v1/v2 manifests (`manifest.rs`, `bucket.rs`) and ATST record envelope (`state.rs`) with deterministic encoding, size bounds, envelope checksums, and malformed-input rejection. The envelope is not the complete typed Atto value ABI.
- End-to-end `BucketCheckpointer<T>` (`bucket.rs`) for `define durable actor` host storage: tenant-isolated object keys (`tenants/<tenant>/chunks/<sha256>` and `tenants/<tenant>/actors/<actor-hex>/head`), cryptographic `tenant_hash` manifest binding, deduplicated multi-chunk conditional uploads, `ATCP\x00\x02` conditional manifest CAS, `UnknownCommit` reconciliation by `operation_id`, verified bounded restore, storage-fenced migration (`activate_and_restore`), and state-only copy-on-write forks (`fork_data_only`).
- Crash-atomic local filesystem object/bucket adapter `FsBucket` (`fs_bucket.rs`) implementing the exact same `ConditionalTransport` + `ManifestTransport` contract as `SdkTransport` (`s3_sdk.rs`).
- Protected-root reclamation planner `ProtectionRegistry` (`reclamation.rs`) enforcing `R01`–`R03` (restore pins, pending/ambiguous upload reservations, and historical retention windows; inventory-only deletion is rejected).
- End-to-end lifecycle and wire-protocol test suites (`tests/bucket_checkpoint.rs`, `tests/bucket_e2e_lifecycle.rs`) covering supervised `define durable actor` turn loops (operation-ID dedupe, outbox settlement, speculative rollback, passivation, split-brain failover), `cow::Image` chunk sharing across forks, fenced `V1 -> V2` schema migration, multi-tenant concurrent readers/writers, a five-phase subprocess exit matrix, and an in-process AWS S3 SDK HTTP/1.1 SigV4 conditional-CAS wire harness.
- Local SQLite WAL/FULL ledger with monotonically increasing local epochs, generation CAS, chunk verification before publication, and reopen/subprocess-exit recovery tests.
- Explicit asynchronous remote chunk contract, deterministic fault model, bounded immutable-upload reconciliation, and S3-compatible conditional chunk adapter logic.
- Remote manifest CAS contract with ambiguous-write reconciliation.

## Evidence and limitations

GitHub Actions run [52187478915](https://github.com/atto-lang/atto-common-source/actions/runs/52187478915) reported success for commit `c72dd8fb95e3d007effccf809254618b69b07cb9`, including the Cargo test step. That result does not qualify later commits.

Additional regression tests cover two competing manifest publishers, lost acknowledgments before and after publication, superseding writes, cancellation, conditional chunk creation/reuse, bounded reads and integrity rejection. These use immediate in-memory transports, not live cloud services.

Local publication assumes one trusted local filesystem and no concurrent chunk deletion. Process exit tests do not simulate power failure. An opt-in authenticated AWS SDK S3-compatible host transport has now been added, but is not yet qualified; no native GCS client exists. A manifest CAS token is not an ownership lease. Distributed fencing, typed compiler-derived state codecs, external effect protection, remote durability and cross-backend actor restoration remain unqualified.

No Python, interpreter or tracing GC is introduced. This is host-only Rust evidence, not evidence of guest AOT or cross-backend parity.

## Next gates

Qualify exact-head CI; implement authenticated and cancellation-aware transport with streaming bounded reads; test against a controlled S3-compatible service; qualify each real provider independently; implement distributed ownership and checkpoint publication with explicit retention and durability contracts. See atto-platform-conformance #2424 and #2426, and atto-formal-verification #162 for related candidate contracts.

## SDK host transport (candidate; qualification pending)

`cargo test --manifest-path Cargo.toml --features s3-sdk` builds the optional AWS SDK transport, cancellation/deadline tests and jittered retry tests. The SDK client is configured by the host (scoped credentials, region, endpoint and TLS). The adapter rebuilds the client with automatic retries disabled; only immutable writes use bounded application retries. Use distinct caller-provided jitter seeds. Reads enforce an accumulated byte budget and check declared length, but the SDK owns internal transport buffers. In-flight cancelled writes are ambiguous, not necessarily uncommitted.

The dedicated CI job starts an isolated loopback MinIO instance, uses disposable test-only credentials, and exercises conditional creation, digest integrity, bounded reads, and stale manifest ETag rejection. No real provider credentials are required, and no cloud bucket is created by that test. Actual S3, R2 and GCS qualification requires separate authorized disposable provider environments. See provider matrix in atto-platform-conformance #2426.

Prior exact-head local test evidence: [run 52194155169](https://github.com/atto-lang/atto-common-source/actions/runs/52194155169), commit `0d9c64bf59b781763c02403314dfff5b93730989`. New SDK feature and MinIO tests are unqualified until the exact-head steps complete.

Production ownership of provider adapters should be reconciled with atto-open-infra/atto-storage-buckets.rs #1. The host prototype is an executable reference, not a competing production storage subsystem. OresVM integration must preserve explicit suspension and ownership, concurrent actors by default, explicit serial actors, and AOT/zero guest GC.

## Local state-only copy-on-write forks (candidate)

`Ledger::fork_data_only` checks the source's current epoch, exact generation and published manifest, rejects an already allocated child ID, verifies every referenced immutable chunk, and inserts a distinct inactive child in one SQLite immediate transaction. The child starts at generation 1 with epoch 0 and mailbox cursor 0. Epoch 0 cannot publish; a subsequent local acquisition is required. A new checkpoint may retain unchanged chunk hashes and allocate new hashes for changed chunks, without changing the parent's checkpoint.

A trusted host authorization callback must establish that the exact source state is forkable: no embedded linear resources, authority, pending effects, inbox/outbox, or non-forkable capabilities. This callback is not a typed compiler proof. Do not use this prototype as an actor cloning, mailbox replay, or distributed ownership API. Tests cover independent state changes, reopen, stale source, occupied destination, rejected authorization and missing chunks.

`Ledger::live_checkpoint_chunks` inventories committed roots, including inactive forks, in one database read snapshot. It is intentionally advisory. It cannot authorize deletion: in-flight uploads, readers/restores, historical snapshots, remote replicas and retention policy are not yet tracked. Physical deletion must remain disabled until those roots and a race-free reclamation protocol exist.

The initial SDK-enabled CI compiled and passed 28 ordinary tests at `2e182feafb44d0adf0a546ecc6037bcc28d30c64` ([run 52198466954](https://github.com/atto-lang/atto-common-source/actions/runs/52198466954)); the signed MinIO test was not executed because the Quay image pull returned 401. The workflow now attempts the upstream Docker Hub release first and falls back to Quay, failing if both fail. Exact-head qualification of both the registry change and fork/root inventory remains pending.

## Copy-on-write staging

The host-only cow::Image holds a bounded, fixed-length encoded state image. Forking clones the page table. A write validates the entire range, then copies only shared pages whose bytes change. Stage a frozen fork on a storage worker while the owner continues writing. The storage borrow ties cached IDs to one immutable ChunkStore. Keep all referenced chunks pinned and available through manifest publication and recovery. There is no garbage collector or automatic retention protocol in this prototype.

Successful page puts survive a partial staging failure. Only a successful stage returns the complete ordered ID list. Publishing a manifest, fencing the writer and assigning an independent child identity and inbox remain separate operations. Concurrent staging of a shared uncached page may issue identical idempotent puts. Fork and stage both walk the page table. This is a Rust host prototype and does not add a guest allocator or a tracing collector.
