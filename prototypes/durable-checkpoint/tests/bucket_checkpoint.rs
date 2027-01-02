//! End-to-end acceptance tests for `define durable actor` object/bucket checkpointing.
//!
//! Covers positive and negative scenarios from:
//! - `atto-platform-conformance/docs/architecture/durable-actor-object-storage.md`
//! - `atto-formal-verification/docs/durable-checkpoint/remote-manifest-cas.md`
//! - `atto-platform-conformance/fixtures/durable-checkpoint/fork-reclamation-v1.json`
use atto_durable_checkpoint_poc::{
    bucket::{
        chunk_key, head_key, hex_encode, sha256_bytes, BucketCheckpointer, BucketError,
        CheckpointPolicy, CommitParams, ExpectedHead, ReconcileOutcome, RestoreGuard,
    },
    fs_bucket::FsBucket,
    reclamation::{
        delete_from_committed_inventory_only, ProtectionRegistry, ReclamationError,
    },
    remote::{Pending, RemoteError, Request},
    remote_manifest::{Head, ManifestTransport, Version},
    s3::{ConditionalTransport, Create},
};
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    fs,
    future::Future,
    path::Path,
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Barrier, Mutex,
    },
    task::{Context, Poll, Wake, Waker},
    time::{Duration, Instant},
};

struct Noop;
impl Wake for Noop {
    fn wake(self: Arc<Self>) {}
}

fn run<F: Future>(future: F) -> F::Output {
    let mut f = Box::pin(future);
    let w = Waker::from(Arc::new(Noop));
    match f.as_mut().poll(&mut Context::from_waker(&w)) {
        Poll::Ready(out) => out,
        Poll::Pending => panic!("local/fault test transport must not suspend"),
    }
}

fn req(cancelled: &AtomicBool) -> Request<'_> {
    Request {
        deadline: Instant::now() + Duration::from_secs(30),
        cancelled,
    }
}

#[derive(Debug)]
enum InjectedFault {
    ChunkBeforeWrite(RemoteError),
    ChunkLostAck,
    ManifestLostBeforeCommit,
    ManifestLostAfterCommit,
    ManifestLostAfterCommitAndReadFails,
    ManifestLostThenSuperseded(Vec<u8>),
    ReadOutage,
}

/// Fault-injecting wrapper around any bucket transport (including real `FsBucket`).
struct FaultBucket<T> {
    inner: T,
    chunk_creates: AtomicUsize,
    chunk_reads: AtomicUsize,
    manifest_writes: AtomicUsize,
    faults: Mutex<VecDeque<InjectedFault>>,
    fail_next_manifest_read: AtomicBool,
}

impl<T> FaultBucket<T> {
    fn new(inner: T) -> Self {
        Self {
            inner,
            chunk_creates: AtomicUsize::new(0),
            chunk_reads: AtomicUsize::new(0),
            manifest_writes: AtomicUsize::new(0),
            faults: Mutex::new(VecDeque::new()),
            fail_next_manifest_read: AtomicBool::new(false),
        }
    }

    fn push_fault(&self, fault: InjectedFault) {
        self.faults.lock().unwrap().push_back(fault);
    }
}

impl<T: ConditionalTransport> ConditionalTransport for FaultBucket<T> {
    fn create<'a>(&'a self, key: &'a str, bytes: &'a [u8], r: Request<'a>) -> Pending<'a, Create> {
        Box::pin(async move {
            r.check()?;
            self.chunk_creates.fetch_add(1, Ordering::SeqCst);
            let next = {
                let mut q = self.faults.lock().unwrap();
                match q.front() {
                    Some(InjectedFault::ChunkBeforeWrite(_) | InjectedFault::ChunkLostAck) => {
                        q.pop_front()
                    }
                    _ => None,
                }
            };
            match next {
                Some(InjectedFault::ChunkBeforeWrite(err)) => Err(err),
                Some(InjectedFault::ChunkLostAck) => {
                    let _ = self.inner.create(key, bytes, r).await?;
                    Err(RemoteError::UnknownCommit)
                }
                _ => self.inner.create(key, bytes, r).await,
            }
        })
    }

    fn read<'a>(&'a self, key: &'a str, max: usize, r: Request<'a>) -> Pending<'a, Vec<u8>> {
        Box::pin(async move {
            r.check()?;
            self.chunk_reads.fetch_add(1, Ordering::SeqCst);
            let outage = {
                let mut q = self.faults.lock().unwrap();
                if matches!(q.front(), Some(InjectedFault::ReadOutage)) {
                    q.pop_front();
                    true
                } else {
                    false
                }
            };
            if outage {
                return Err(RemoteError::Retryable);
            }
            self.inner.read(key, max, r).await
        })
    }
}

impl<T: ManifestTransport> ManifestTransport for FaultBucket<T> {
    fn read<'a>(&'a self, key: &'a str, max: usize, r: Request<'a>) -> Pending<'a, Option<Head>> {
        Box::pin(async move {
            r.check()?;
            if self.fail_next_manifest_read.swap(false, Ordering::SeqCst) {
                return Err(RemoteError::UnknownCommit);
            }
            self.inner.read(key, max, r).await
        })
    }

    fn replace<'a>(
        &'a self,
        key: &'a str,
        expected: Option<&'a Version>,
        bytes: &'a [u8],
        r: Request<'a>,
    ) -> Pending<'a, Version> {
        Box::pin(async move {
            r.check()?;
            self.manifest_writes.fetch_add(1, Ordering::SeqCst);
            let next = {
                let mut q = self.faults.lock().unwrap();
                match q.front() {
                    Some(
                        InjectedFault::ManifestLostBeforeCommit
                        | InjectedFault::ManifestLostAfterCommit
                        | InjectedFault::ManifestLostAfterCommitAndReadFails
                        | InjectedFault::ManifestLostThenSuperseded(_),
                    ) => q.pop_front(),
                    _ => None,
                }
            };
            match next {
                Some(InjectedFault::ManifestLostBeforeCommit) => Err(RemoteError::UnknownCommit),
                Some(InjectedFault::ManifestLostAfterCommit) => {
                    let _ = self.inner.replace(key, expected, bytes, r).await?;
                    Err(RemoteError::UnknownCommit)
                }
                Some(InjectedFault::ManifestLostAfterCommitAndReadFails) => {
                    let _ = self.inner.replace(key, expected, bytes, r).await?;
                    self.fail_next_manifest_read.store(true, Ordering::SeqCst);
                    Err(RemoteError::UnknownCommit)
                }
                Some(InjectedFault::ManifestLostThenSuperseded(superseding)) => {
                    let v1 = self
                        .inner
                        .replace(
                            key,
                            expected,
                            bytes,
                            Request {
                                deadline: r.deadline,
                                cancelled: r.cancelled,
                            },
                        )
                        .await?;
                    let _ = self
                        .inner
                        .replace(key, Some(&v1), &superseding, r)
                        .await?;
                    Err(RemoteError::UnknownCommit)
                }
                _ => self.inner.replace(key, expected, bytes, r).await,
            }
        })
    }
}

fn small_policy() -> CheckpointPolicy {
    CheckpointPolicy {
        chunk_bytes: 4,
        max_state_bytes: 1024,
        chunk_put_attempts: 3,
    }
}

#[test]
fn multi_chunk_commit_dedup_incremental_update_and_record_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let bucket = FaultBucket::new(FsBucket::open(dir.path()).unwrap());
    let cp = BucketCheckpointer::new(bucket, small_policy()).unwrap();
    let c = AtomicBool::new(false);
    let actor = [1u8; 16];
    let schema = [2u8; 32];
    let code = [3u8; 32];

    // Repeated 4-byte chunk "aaaa" should upload only once within the same commit.
    let r1 = run(cp.commit(
        CommitParams {
            tenant: "tenant-alpha",
            actor,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [10u8; 32],
            schema,
            code,
            mailbox_cursor: 5,
            dedupe_outbox: b"receipt:1",
            state: b"aaaaaaaabbbb",
        },
        &req(&c),
    ))
    .unwrap();
    assert_eq!(r1.generation, 1);
    assert_eq!(r1.chunk_count, 3);
    assert_eq!(cp.transport.chunk_creates.load(Ordering::SeqCst), 2);

    // Incremental update modifies only the middle chunk; existing chunk "aaaa" hits Exists + verify.
    let r2 = run(cp.commit(
        CommitParams {
            tenant: "tenant-alpha",
            actor,
            epoch: 1,
            expected: ExpectedHead::Present {
                version: r1.version.clone(),
                epoch: 1,
                generation: 1,
            },
            operation_id: [11u8; 32],
            schema,
            code,
            mailbox_cursor: 6,
            dedupe_outbox: b"receipt:2",
            state: b"aaaaxxxxaaaa",
        },
        &req(&c),
    ))
    .unwrap();
    assert_eq!(r2.generation, 2);

    let guard = RestoreGuard {
        expected_schema: schema,
        expected_code: Some(code),
        min_epoch: 1,
        allow_inactive_seed: false,
    };
    let restored = run(cp.restore("tenant-alpha", actor, guard, |_| Ok(()), &req(&c)))
        .unwrap()
        .unwrap();
    assert_eq!(restored.state, b"aaaaxxxxaaaa");
    assert_eq!(restored.manifest.mailbox_cursor, 6);
    assert_eq!(restored.manifest.dedupe_outbox, b"receipt:2");

    // Empty state (0 bytes, 0 chunks) and typed ATST record roundtrip on a second actor.
    let actor2 = [2u8; 16];
    let empty = run(cp.commit(
        CommitParams {
            tenant: "tenant-alpha",
            actor: actor2,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [12u8; 32],
            schema,
            code,
            mailbox_cursor: 0,
            dedupe_outbox: b"",
            state: b"",
        },
        &req(&c),
    ))
    .unwrap();
    assert_eq!(empty.chunk_count, 0);
    assert_eq!(
        run(cp.restore("tenant-alpha", actor2, guard, |_| Ok(()), &req(&c)))
            .unwrap()
            .unwrap()
            .state,
        b""
    );

    let fields = BTreeMap::from([(1u32, b"count=42".to_vec()), (2u32, vec![1])]);
    let rec_receipt = run(cp.commit_record(
        "tenant-alpha",
        actor2,
        1,
        ExpectedHead::Present {
            version: empty.version,
            epoch: 1,
            generation: 1,
        },
        [13u8; 32],
        schema,
        code,
        1,
        b"",
        &fields,
        &req(&c),
    ))
    .unwrap();
    assert_eq!(rec_receipt.generation, 2);
    let (_, decoded) = run(cp.restore_record("tenant-alpha", actor2, guard, |_| Ok(()), &req(&c)))
        .unwrap()
        .unwrap();
    assert_eq!(decoded, fields);
}

#[test]
fn tenant_isolation_rejects_cross_tenant_manifest_transplant() {
    let dir = tempfile::tempdir().unwrap();
    let cp = BucketCheckpointer::new(FsBucket::open(dir.path()).unwrap(), small_policy()).unwrap();
    let c = AtomicBool::new(false);
    let actor = [9u8; 16];
    let schema = [2u8; 32];
    let code = [3u8; 32];

    run(cp.commit(
        CommitParams {
            tenant: "tenant-a",
            actor,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [1u8; 32],
            schema,
            code,
            mailbox_cursor: 1,
            dedupe_outbox: b"",
            state: b"secret-a",
        },
        &req(&c),
    ))
    .unwrap();

    // Tenant B has no checkpoint for the same actor ID.
    let guard = RestoreGuard {
        expected_schema: schema,
        expected_code: Some(code),
        min_epoch: 1,
        allow_inactive_seed: false,
    };
    assert_eq!(
        run(cp.restore("tenant-b", actor, guard, |_| Ok(()), &req(&c))).unwrap(),
        None
    );

    // Simulate bucket misconfiguration / cross-prefix transplant of Tenant A's raw manifest into Tenant B.
    let src_path = cp
        .transport
        .object_path(&head_key("tenant-a", actor).unwrap())
        .unwrap();
    let dst_path = cp
        .transport
        .object_path(&head_key("tenant-b", actor).unwrap())
        .unwrap();
    fs::create_dir_all(dst_path.parent().unwrap()).unwrap();
    fs::copy(&src_path, &dst_path).unwrap();

    // Restore under tenant-b must reject the transplanted manifest due to tenant_hash mismatch.
    assert_eq!(
        run(cp.restore("tenant-b", actor, guard, |_| Ok(()), &req(&c))),
        Err(BucketError::Remote(RemoteError::Integrity))
    );
}

#[test]
fn lost_acks_ambiguous_commits_and_reconciliation_paths() {
    let dir = tempfile::tempdir().unwrap();
    let bucket = FaultBucket::new(FsBucket::open(dir.path()).unwrap());
    let cp = BucketCheckpointer::new(bucket, small_policy()).unwrap();
    let c = AtomicBool::new(false);
    let actor = [4u8; 16];
    let schema = [2u8; 32];
    let code = [3u8; 32];

    // 1. Transient chunk write failure + lost chunk ack + lost manifest ack after commit:
    //    chunk retry + publish read-back reconcile succeed in 1 manifest write!
    cp.transport
        .push_fault(InjectedFault::ChunkBeforeWrite(RemoteError::Retryable));
    cp.transport.push_fault(InjectedFault::ChunkLostAck);
    cp.transport
        .push_fault(InjectedFault::ManifestLostAfterCommit);

    let r1 = run(cp.commit(
        CommitParams {
            tenant: "t1",
            actor,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [21u8; 32],
            schema,
            code,
            mailbox_cursor: 1,
            dedupe_outbox: b"",
            state: b"data",
        },
        &req(&c),
    ))
    .unwrap();
    assert_eq!(r1.generation, 1);
    assert_eq!(cp.transport.manifest_writes.load(Ordering::SeqCst), 1);

    // 2. Manifest lost BEFORE commit -> commit returns UnknownCommit; reconcile observes prior head.
    cp.transport
        .push_fault(InjectedFault::ManifestLostBeforeCommit);
    let op2 = [22u8; 32];
    assert_eq!(
        run(cp.commit(
            CommitParams {
                tenant: "t1",
                actor,
                epoch: 1,
                expected: ExpectedHead::Present {
                    version: r1.version.clone(),
                    epoch: 1,
                    generation: 1,
                },
                operation_id: op2,
                schema,
                code,
                mailbox_cursor: 2,
                dedupe_outbox: b"",
                state: b"next",
            },
            &req(&c),
        )),
        Err(BucketError::Remote(RemoteError::UnknownCommit))
    );
    match run(cp.reconcile("t1", actor, 1, 2, op2, &req(&c))).unwrap() {
        ReconcileOutcome::NotCommittedPrior(prior) => {
            assert_eq!(prior.manifest.generation, 1);
            assert_eq!(prior.version, r1.version);
        }
        other => panic!("expected NotCommittedPrior, got {other:?}"),
    }

    // 3. Manifest lost AFTER commit AND immediate read-back also fails -> commit returns
    //    UnknownCommit; subsequent supervisor reconcile() resolves Committed(receipt)!
    cp.transport
        .push_fault(InjectedFault::ManifestLostAfterCommitAndReadFails);
    assert_eq!(
        run(cp.commit(
            CommitParams {
                tenant: "t1",
                actor,
                epoch: 1,
                expected: ExpectedHead::Present {
                    version: r1.version.clone(),
                    epoch: 1,
                    generation: 1,
                },
                operation_id: op2,
                schema,
                code,
                mailbox_cursor: 2,
                dedupe_outbox: b"",
                state: b"next",
            },
            &req(&c),
        )),
        Err(BucketError::Remote(RemoteError::UnknownCommit))
    );
    let r2 = match run(cp.reconcile("t1", actor, 1, 2, op2, &req(&c))).unwrap() {
        ReconcileOutcome::Committed(receipt) => receipt,
        other => panic!("expected Committed, got {other:?}"),
    };
    assert_eq!(r2.generation, 2);
    assert_eq!(r2.operation_id, op2);

    // 4. Lost commit then superseded by epoch 2 -> reconcile reports SupersededOrAmbiguous.
    let head2 = run(cp.load_head("t1", actor, &req(&c))).unwrap().unwrap();
    let mut superseding = head2.manifest.clone();
    superseding.epoch = 2;
    superseding.generation = 4;
    superseding.operation_id = [99u8; 32];
    cp.transport
        .push_fault(InjectedFault::ManifestLostThenSuperseded(
            superseding.encode().unwrap(),
        ));
    let op3 = [23u8; 32];
    assert_eq!(
        run(cp.commit(
            CommitParams {
                tenant: "t1",
                actor,
                epoch: 1,
                expected: head2.as_expected(),
                operation_id: op3,
                schema,
                code,
                mailbox_cursor: 3,
                dedupe_outbox: b"",
                state: b"next",
            },
            &req(&c),
        )),
        Err(BucketError::Remote(RemoteError::UnknownCommit))
    );
    assert!(matches!(
        run(cp.reconcile("t1", actor, 1, 3, op3, &req(&c))).unwrap(),
        ReconcileOutcome::SupersededOrAmbiguous(h) if h.manifest.epoch == 2 && h.manifest.generation == 4
    ));
}

#[test]
fn concurrent_writers_and_fenced_migration_reject_stale_owner() {
    let dir = tempfile::tempdir().unwrap();
    let cp = BucketCheckpointer::new(FsBucket::open(dir.path()).unwrap(), small_policy()).unwrap();
    let c = AtomicBool::new(false);
    let actor = [5u8; 16];
    let schema = [2u8; 32];
    let code = [3u8; 32];

    let r1 = run(cp.commit(
        CommitParams {
            tenant: "prod",
            actor,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [1u8; 32],
            schema,
            code,
            mailbox_cursor: 1,
            dedupe_outbox: b"",
            state: b"v1-state",
        },
        &req(&c),
    ))
    .unwrap();

    // Two concurrent commits racing on r1.version: exactly one wins, the other gets Conflict.
    let barrier = Barrier::new(2);
    let (a, b) = std::thread::scope(|s| {
        let left = s.spawn(|| {
            barrier.wait();
            run(cp.commit(
                CommitParams {
                    tenant: "prod",
                    actor,
                    epoch: 1,
                    expected: ExpectedHead::Present {
                        version: r1.version.clone(),
                        epoch: 1,
                        generation: 1,
                    },
                    operation_id: [2u8; 32],
                    schema,
                    code,
                    mailbox_cursor: 2,
                    dedupe_outbox: b"",
                    state: b"left-win",
                },
                &req(&c),
            ))
        });
        let right = s.spawn(|| {
            barrier.wait();
            run(cp.commit(
                CommitParams {
                    tenant: "prod",
                    actor,
                    epoch: 1,
                    expected: ExpectedHead::Present {
                        version: r1.version.clone(),
                        epoch: 1,
                        generation: 1,
                    },
                    operation_id: [3u8; 32],
                    schema,
                    code,
                    mailbox_cursor: 2,
                    dedupe_outbox: b"",
                    state: b"rightwin",
                },
                &req(&c),
            ))
        });
        (left.join().unwrap(), right.join().unwrap())
    });
    assert_ne!(a.is_ok(), b.is_ok());
    let winner = a.or(b).unwrap();

    // Node B migrates the actor under epoch = 2 using activate_and_restore, rotating the bucket ETag.
    let guard = RestoreGuard {
        expected_schema: schema,
        expected_code: Some(code),
        min_epoch: 1,
        allow_inactive_seed: false,
    };
    let activated = run(cp.activate_and_restore(
        "prod",
        actor,
        2,
        [50u8; 32],
        guard,
        |_| Ok(()),
        &req(&c),
    ))
    .unwrap()
    .unwrap();
    assert_eq!(activated.manifest.epoch, 2);
    assert_eq!(activated.manifest.generation, 3);
    assert_ne!(activated.version, winner.version);

    // Stale Node A (still holding epoch 1 and winner.version) is immediately rejected by bucket CAS!
    assert_eq!(
        run(cp.commit(
            CommitParams {
                tenant: "prod",
                actor,
                epoch: 1,
                expected: ExpectedHead::Present {
                    version: winner.version,
                    epoch: 1,
                    generation: 2,
                },
                operation_id: [51u8; 32],
                schema,
                code,
                mailbox_cursor: 3,
                dedupe_outbox: b"",
                state: b"stale!!!",
            },
            &req(&c),
        )),
        Err(BucketError::Remote(RemoteError::Conflict))
    );

    // Even if Node A reads the new head version, committing with epoch = 1 < 2 fails EpochRegression.
    assert_eq!(
        run(cp.commit(
            CommitParams {
                tenant: "prod",
                actor,
                epoch: 1,
                expected: ExpectedHead::Present {
                    version: activated.version,
                    epoch: 2,
                    generation: 3,
                },
                operation_id: [52u8; 32],
                schema,
                code,
                mailbox_cursor: 3,
                dedupe_outbox: b"",
                state: b"stale!!!",
            },
            &req(&c),
        )),
        Err(BucketError::EpochRegression {
            presented: 1,
            minimum: 2,
        })
    );
}

#[test]
fn restore_rejects_schema_code_auth_budget_corrupt_missing_and_outage() {
    let dir = tempfile::tempdir().unwrap();
    let bucket = FaultBucket::new(FsBucket::open(dir.path()).unwrap());
    let cp = BucketCheckpointer::new(bucket, small_policy()).unwrap();
    let c = AtomicBool::new(false);
    let actor = [6u8; 16];
    let schema = [2u8; 32];
    let code = [3u8; 32];

    run(cp.commit(
        CommitParams {
            tenant: "t1",
            actor,
            epoch: 2,
            expected: ExpectedHead::Absent,
            operation_id: [1u8; 32],
            schema,
            code,
            mailbox_cursor: 1,
            dedupe_outbox: b"",
            state: b"abcdwxyz",
        },
        &req(&c),
    ))
    .unwrap();

    let base_guard = RestoreGuard {
        expected_schema: schema,
        expected_code: Some(code),
        min_epoch: 2,
        allow_inactive_seed: false,
    };

    // Wrong schema -> SchemaMismatch
    assert!(matches!(
        run(cp.restore(
            "t1",
            actor,
            RestoreGuard {
                expected_schema: [9u8; 32],
                ..base_guard
            },
            |_| Ok(()),
            &req(&c)
        )),
        Err(BucketError::SchemaMismatch { .. })
    ));

    // Wrong code -> CodeMismatch
    assert!(matches!(
        run(cp.restore(
            "t1",
            actor,
            RestoreGuard {
                expected_code: Some([9u8; 32]),
                ..base_guard
            },
            |_| Ok(()),
            &req(&c)
        )),
        Err(BucketError::CodeMismatch { .. })
    ));

    // Higher required epoch -> EpochRegression
    assert_eq!(
        run(cp.restore(
            "t1",
            actor,
            RestoreGuard {
                min_epoch: 3,
                ..base_guard
            },
            |_| Ok(()),
            &req(&c)
        )),
        Err(BucketError::EpochRegression {
            presented: 2,
            minimum: 3,
        })
    );

    // Host authorization denial -> Unauthorized
    assert_eq!(
        run(cp.restore(
            "t1",
            actor,
            base_guard,
            |_| Err("capability revoked".into()),
            &req(&c)
        )),
        Err(BucketError::Unauthorized("capability revoked".into()))
    );

    // Tighter restore byte budget rejects BEFORE downloading any chunks!
    let reads_before = cp.transport.chunk_reads.load(Ordering::SeqCst);
    let tight = BucketCheckpointer::new(
        FsBucket::open(dir.path()).unwrap(),
        CheckpointPolicy {
            chunk_bytes: 4,
            max_state_bytes: 6,
            chunk_put_attempts: 1,
        },
    )
    .unwrap();
    assert_eq!(
        run(tight.restore("t1", actor, base_guard, |_| Ok(()), &req(&c))),
        Err(BucketError::BudgetExceeded)
    );
    assert_eq!(cp.transport.chunk_reads.load(Ordering::SeqCst), reads_before);

    // Provider read outage -> Remote(Retryable)
    cp.transport.push_fault(InjectedFault::ReadOutage);
    assert_eq!(
        run(cp.restore("t1", actor, base_guard, |_| Ok(()), &req(&c))),
        Err(BucketError::Remote(RemoteError::Retryable))
    );

    // Corrupt chunk bytes on disk -> Remote(Integrity)
    let chunk0_hex = hex_encode(&sha256_bytes(b"abcd"));
    let chunk0_path = cp
        .transport
        .inner
        .object_path(&chunk_key("t1", &chunk0_hex).unwrap())
        .unwrap();
    fs::write(&chunk0_path, b"zzzz").unwrap();
    assert_eq!(
        run(cp.restore("t1", actor, base_guard, |_| Ok(()), &req(&c))),
        Err(BucketError::Remote(RemoteError::Integrity))
    );

    // Missing chunk on disk -> MissingChunk { index: 0, .. }
    fs::remove_file(&chunk0_path).unwrap();
    assert_eq!(
        run(cp.restore("t1", actor, base_guard, |_| Ok(()), &req(&c))),
        Err(BucketError::MissingChunk {
            index: 0,
            digest: sha256_bytes(b"abcd"),
        })
    );
}

#[test]
fn fork_and_reclamation_conformance_cases_f01_through_r03() {
    let dir = tempfile::tempdir().unwrap();
    let cp = BucketCheckpointer::new(FsBucket::open(dir.path()).unwrap(), small_policy()).unwrap();
    let c = AtomicBool::new(false);
    let parent = [1u8; 16];
    let child = [2u8; 16];
    let occupied = [3u8; 16];
    let schema = [2u8; 32];
    let code = [3u8; 32];

    // Setup parent with chunks A ("aaaa") and B ("bbbb").
    let p1 = run(cp.commit(
        CommitParams {
            tenant: "t-fork",
            actor: parent,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [1u8; 32],
            schema,
            code,
            mailbox_cursor: 9,
            dedupe_outbox: b"pending-effect",
            state: b"aaaabbbb",
        },
        &req(&c),
    ))
    .unwrap();

    // F06: host authorization rejects pending effects.
    assert_eq!(
        run(cp.fork_data_only(
            "t-fork",
            parent,
            &p1.version,
            1,
            1,
            child,
            |m| {
                if !m.dedupe_outbox.is_empty() {
                    return Err("pending effects cannot fork".into());
                }
                Ok(())
            },
            &req(&c),
        )),
        Err(BucketError::Unauthorized(
            "pending effects cannot fork".into()
        ))
    );
    assert_eq!(run(cp.load_head("t-fork", child, &req(&c))).unwrap(), None);

    // Clear parent's outbox at generation 2.
    let p2 = run(cp.commit(
        CommitParams {
            tenant: "t-fork",
            actor: parent,
            epoch: 1,
            expected: ExpectedHead::Present {
                version: p1.version.clone(),
                epoch: 1,
                generation: 1,
            },
            operation_id: [2u8; 32],
            schema,
            code,
            mailbox_cursor: 10,
            dedupe_outbox: b"",
            state: b"aaaabbbb",
        },
        &req(&c),
    ))
    .unwrap();

    // F04: fork with stale source version/generation fails without creating child.
    assert_eq!(
        run(cp.fork_data_only(
            "t-fork",
            parent,
            &p1.version,
            1,
            1,
            child,
            |_| Ok(()),
            &req(&c),
        )),
        Err(BucketError::SourceStale)
    );

    // F01 & F08: two concurrent publishers race to fork into the same unallocated child -> one wins.
    let gate = Barrier::new(2);
    let (f_left, f_right) = std::thread::scope(|s| {
        let l = s.spawn(|| {
            gate.wait();
            run(cp.fork_data_only(
                "t-fork",
                parent,
                &p2.version,
                1,
                2,
                child,
                |_| Ok(()),
                &req(&c),
            ))
        });
        let r = s.spawn(|| {
            gate.wait();
            run(cp.fork_data_only(
                "t-fork",
                parent,
                &p2.version,
                1,
                2,
                child,
                |_| Ok(()),
                &req(&c),
            ))
        });
        (l.join().unwrap(), r.join().unwrap())
    });
    assert_ne!(f_left.is_ok(), f_right.is_ok());
    let seed = match (f_left, f_right) {
        (Ok(h), Err(BucketError::ChildOccupied)) | (Err(BucketError::ChildOccupied), Ok(h)) => h,
        other => panic!("expected one fork winner and one ChildOccupied, got {other:?}"),
    };
    assert_eq!(seed.manifest.epoch, 0);
    assert_eq!(seed.manifest.generation, 1);
    assert_eq!(seed.manifest.mailbox_cursor, 0);
    assert_eq!(
        seed.manifest.chunks,
        vec![sha256_bytes(b"aaaa"), sha256_bytes(b"bbbb")]
    );

    // F05: fork into already occupied actor fails cleanly.
    run(cp.commit(
        CommitParams {
            tenant: "t-fork",
            actor: occupied,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [3u8; 32],
            schema,
            code,
            mailbox_cursor: 0,
            dedupe_outbox: b"",
            state: b"zzzz",
        },
        &req(&c),
    ))
    .unwrap();
    assert_eq!(
        run(cp.fork_data_only(
            "t-fork",
            parent,
            &p2.version,
            1,
            2,
            occupied,
            |_| Ok(()),
            &req(&c),
        )),
        Err(BucketError::ChildOccupied)
    );

    // F02: inactive child cannot commit at epoch 0 or restore as active without activation.
    assert_eq!(
        run(cp.commit(
            CommitParams {
                tenant: "t-fork",
                actor: child,
                epoch: 0,
                expected: seed.as_expected(),
                operation_id: [4u8; 32],
                schema,
                code,
                mailbox_cursor: 1,
                dedupe_outbox: b"",
                state: b"aaaaxxxx",
            },
            &req(&c),
        )),
        Err(BucketError::InactiveEpoch)
    );
    let guard = RestoreGuard {
        expected_schema: schema,
        expected_code: Some(code),
        min_epoch: 0,
        allow_inactive_seed: false,
    };
    assert_eq!(
        run(cp.restore("t-fork", child, guard, |_| Ok(()), &req(&c))),
        Err(BucketError::InactiveEpoch)
    );

    // F03: activate child into epoch 1, then update only chunk B -> C ("cccc").
    let child_active = run(cp.activate_and_restore(
        "t-fork",
        child,
        1,
        [5u8; 32],
        guard,
        |_| Ok(()),
        &req(&c),
    ))
    .unwrap()
    .unwrap();
    assert_eq!(child_active.state, b"aaaabbbb");
    assert_eq!(child_active.manifest.epoch, 1);
    assert_eq!(child_active.manifest.generation, 2);

    run(cp.commit(
        CommitParams {
            tenant: "t-fork",
            actor: child,
            epoch: 1,
            expected: ExpectedHead::Present {
                version: child_active.version,
                epoch: 1,
                generation: 2,
            },
            operation_id: [6u8; 32],
            schema,
            code,
            mailbox_cursor: 1,
            dedupe_outbox: b"",
            state: b"aaaacccc",
        },
        &req(&c),
    ))
    .unwrap();

    // Parent still restores "aaaabbbb"; child restores "aaaacccc".
    assert_eq!(
        run(cp.restore("t-fork", parent, guard, |_| Ok(()), &req(&c)))
            .unwrap()
            .unwrap()
            .state,
        b"aaaabbbb"
    );
    assert_eq!(
        run(cp.restore("t-fork", child, guard, |_| Ok(()), &req(&c)))
            .unwrap()
            .unwrap()
            .state,
        b"aaaacccc"
    );

    // R01, R02, R03: inventory includes union {A, B, C}; inventory-only delete is denied;
    // ProtectionRegistry protects active restore pins and in-flight upload reservations.
    let hash_a = sha256_bytes(b"aaaa");
    let hash_b = sha256_bytes(b"bbbb");
    let hash_c = sha256_bytes(b"cccc");
    let hash_inflight = sha256_bytes(b"dddd");
    let hash_orphan = sha256_bytes(b"oooo");

    let roots = run(cp.inventory_roots("t-fork", &[parent, child], &req(&c))).unwrap();
    assert_eq!(roots, BTreeSet::from([hash_a, hash_b, hash_c]));

    let stored = BTreeSet::from([hash_a, hash_b, hash_c, hash_inflight, hash_orphan]);
    assert_eq!(
        delete_from_committed_inventory_only(&roots, &stored),
        Err(ReclamationError::InventoryOnlySweepDenied)
    );

    let mut reg = ProtectionRegistry::new();
    let upload = reg.reserve_upload([hash_inflight]);
    assert_eq!(
        reg.plan_sweep(&roots, &stored).deletable,
        BTreeSet::from([hash_orphan])
    );
    reg.release_upload(upload).unwrap();
    assert_eq!(
        reg.plan_sweep(&roots, &stored).deletable,
        BTreeSet::from([hash_inflight, hash_orphan])
    );

    // F07: if source references a missing chunk, fork_data_only rejects without creating child.
    let b_hex = hex_encode(&hash_b);
    fs::remove_file(
        cp.transport
            .object_path(&chunk_key("t-fork", &b_hex).unwrap())
            .unwrap(),
    )
    .unwrap();
    let child2 = [9u8; 16];
    assert!(matches!(
        run(cp.fork_data_only(
            "t-fork",
            parent,
            &p2.version,
            1,
            2,
            child2,
            |_| Ok(()),
            &req(&c),
        )),
        Err(BucketError::MissingChunk { .. })
    ));
    assert_eq!(run(cp.load_head("t-fork", child2, &req(&c))).unwrap(), None);
}

#[test]
fn fs_bucket_crash_child() {
    let Ok(root) = std::env::var("ATTO_BUCKET_CRASH_ROOT") else {
        return;
    };
    let phase = std::env::var("ATTO_BUCKET_CRASH_PHASE").unwrap();
    let cp = BucketCheckpointer::new(FsBucket::open(Path::new(&root)).unwrap(), small_policy())
        .unwrap();
    let c = AtomicBool::new(false);
    let actor = [8u8; 16];
    let head = run(cp.load_head("crash-t", actor, &req(&c)))
        .unwrap()
        .unwrap();

    if phase == "chunks_only" {
        // Upload new chunks directly to the bucket, then exit abruptly before publishing head!
        let key = chunk_key("crash-t", &hex_encode(&sha256_bytes(b"new1"))).unwrap();
        let _ = run(ConditionalTransport::create(
            &cp.transport,
            &key,
            b"new1",
            req(&c),
        ))
        .unwrap();
    } else if phase == "after_publish" {
        run(cp.commit(
            CommitParams {
                tenant: "crash-t",
                actor,
                epoch: 2,
                expected: head.as_expected(),
                operation_id: [88u8; 32],
                schema: [2u8; 32],
                code: [3u8; 32],
                mailbox_cursor: 2,
                dedupe_outbox: b"",
                state: b"new1new2",
            },
            &req(&c),
        ))
        .unwrap();
    }
    std::process::exit(73);
}

#[test]
fn abrupt_process_exit_before_and_after_bucket_manifest_publication() {
    for phase in ["chunks_only", "after_publish"] {
        let dir = tempfile::tempdir().unwrap();
        let cp = BucketCheckpointer::new(FsBucket::open(dir.path()).unwrap(), small_policy())
            .unwrap();
        let c = AtomicBool::new(false);
        let actor = [8u8; 16];
        let schema = [2u8; 32];
        let code = [3u8; 32];

        run(cp.commit(
            CommitParams {
                tenant: "crash-t",
                actor,
                epoch: 1,
                expected: ExpectedHead::Absent,
                operation_id: [77u8; 32],
                schema,
                code,
                mailbox_cursor: 1,
                dedupe_outbox: b"",
                state: b"old1old2",
            },
            &req(&c),
        ))
        .unwrap();

        let status = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "fs_bucket_crash_child", "--nocapture"])
            .env("ATTO_BUCKET_CRASH_ROOT", dir.path())
            .env("ATTO_BUCKET_CRASH_PHASE", phase)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(73));

        let reopened =
            BucketCheckpointer::new(FsBucket::open(dir.path()).unwrap(), small_policy()).unwrap();
        let restored = run(reopened.restore(
            "crash-t",
            actor,
            RestoreGuard {
                expected_schema: schema,
                expected_code: Some(code),
                min_epoch: 1,
                allow_inactive_seed: false,
            },
            |_| Ok(()),
            &req(&c),
        ))
        .unwrap()
        .unwrap();

        if phase == "chunks_only" {
            assert_eq!(restored.manifest.generation, 1);
            assert_eq!(restored.manifest.epoch, 1);
            assert_eq!(restored.state, b"old1old2");
        } else {
            assert_eq!(restored.manifest.generation, 2);
            assert_eq!(restored.manifest.epoch, 2);
            assert_eq!(restored.state, b"new1new2");
        }
    }
}

#[cfg(feature = "s3-sdk")]
#[test]
fn s3_sdk_transport_wires_into_bucket_checkpointer() {
    use atto_durable_checkpoint_poc::s3_sdk::SdkTransport;
    use aws_sdk_s3::Client;

    fn assert_transport_compatible<T: ConditionalTransport + ManifestTransport>() {}
    fn build(client: Client) -> Result<BucketCheckpointer<SdkTransport>, BucketError> {
        BucketCheckpointer::new(
            SdkTransport::new(client, "durable-actors"),
            CheckpointPolicy::default(),
        )
    }

    assert_transport_compatible::<SdkTransport>();
    let _constructor: fn(Client) -> Result<BucketCheckpointer<SdkTransport>, BucketError> = build;
}
