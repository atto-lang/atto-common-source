//! Comprehensive end-to-end lifecycle, COW-bridge, migration, multi-tenant stress,
//! five-phase subprocess crash, and AWS S3 SDK HTTP wire-protocol tests for
//! `define durable actor` object/bucket checkpointing.
use atto_durable_checkpoint_poc::{
    bucket::{
        chunk_key, head_key, hex_encode, sha256_bytes, BucketCheckpointer, BucketError,
        CheckpointPolicy, CommitParams, ExpectedHead, LoadedHead, RestoreGuard, TenantChunks,
    },
    chunks::ChunkStore,
    cow::Image,
    fs_bucket::FsBucket,
    remote::{RemoteChunks, RemoteError, Request},
    s3::ConditionalTransport,
    state,
};
use std::{
    collections::BTreeMap,
    fs,
    future::Future,
    io,
    path::Path,
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Barrier,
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
        Poll::Pending => panic!("synchronous bucket test transport unexpectedly suspended"),
    }
}

fn req(cancelled: &AtomicBool) -> Request<'_> {
    Request {
        deadline: Instant::now() + Duration::from_secs(30),
        cancelled,
    }
}

// ============================================================================
// 1. End-to-end supervised `define durable actor` turn loop, dedupe, outbox,
//    speculative rollback, passivation, and split-brain failover
// ============================================================================

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct LedgerEnvelope {
    /// operation_id -> committed balance after that turn
    dedupe: BTreeMap<[u8; 32], i64>,
    /// intent_id -> amount awaiting external settlement
    outbox: BTreeMap<u64, i64>,
}

impl LedgerEnvelope {
    fn encode(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&(self.dedupe.len() as u32).to_be_bytes());
        for (op, bal) in &self.dedupe {
            out.extend_from_slice(op);
                out.extend_from_slice(&bal.to_be_bytes());
        }
        out.extend_from_slice(&(self.outbox.len() as u32).to_be_bytes());
        for (id, amt) in &self.outbox {
            out.extend_from_slice(&id.to_be_bytes());
            out.extend_from_slice(&amt.to_be_bytes());
        }
        out
    }

    fn decode(mut b: &[u8]) -> Self {
        if b.is_empty() {
            return Self::default();
        }
        let d_len = u32::from_be_bytes(b[..4].try_into().unwrap()) as usize;
        b = &b[4..];
        let mut dedupe = BTreeMap::new();
        for _ in 0..d_len {
            let op: [u8; 32] = b[..32].try_into().unwrap();
            let bal = i64::from_be_bytes(b[32..40].try_into().unwrap());
            dedupe.insert(op, bal);
            b = &b[40..];
        }
        let o_len = u32::from_be_bytes(b[..4].try_into().unwrap()) as usize;
        b = &b[4..];
        let mut outbox = BTreeMap::new();
        for _ in 0..o_len {
            let id = u64::from_be_bytes(b[..8].try_into().unwrap());
            let amt = i64::from_be_bytes(b[8..16].try_into().unwrap());
            outbox.insert(id, amt);
            b = &b[16..];
        }
        assert!(b.is_empty());
        Self { dedupe, outbox }
    }
}

struct DurableAccountInstance {
    tenant: String,
    actor: [u8; 16],
    schema: [u8; 32],
    code: [u8; 32],
    epoch: u64,
    expected: ExpectedHead,
    mailbox_cursor: u64,
    balance: i64,
    applied_turns: u64,
    audit_blob: Vec<u8>,
    envelope: LedgerEnvelope,
}

impl DurableAccountInstance {
    fn activate_or_provision(
        cp: &BucketCheckpointer<FsBucket>,
        tenant: &str,
        actor: [u8; 16],
        new_epoch: u64,
        activation_op: [u8; 32],
        schema: [u8; 32],
        code: [u8; 32],
        c: &AtomicBool,
    ) -> Result<Self, BucketError> {
        let guard = RestoreGuard {
            expected_schema: schema,
            expected_code: Some(code),
            min_epoch: 0,
            allow_inactive_seed: true,
        };
        match run(cp.activate_and_restore(
            tenant,
            actor,
            new_epoch,
            activation_op,
            guard,
            |_| Ok(()),
            &req(c),
        ))? {
            None => Ok(Self {
                tenant: tenant.to_owned(),
                actor,
                schema,
                code,
                epoch: new_epoch,
                expected: ExpectedHead::Absent,
                mailbox_cursor: 0,
                balance: 0,
                applied_turns: 0,
                audit_blob: Vec::new(),
                envelope: LedgerEnvelope::default(),
            }),
            Some(restored) => {
                let fields = state::decode(&restored.state).map_err(BucketError::StateCodec)?;
                let balance = i64::from_be_bytes(fields[&1].as_slice().try_into().unwrap());
                let applied_turns = u64::from_be_bytes(fields[&2].as_slice().try_into().unwrap());
                let audit_blob = fields[&3].clone();
                let envelope = LedgerEnvelope::decode(&restored.manifest.dedupe_outbox);
                Ok(Self {
                    tenant: tenant.to_owned(),
                    actor,
                    schema,
                    code,
                    epoch: new_epoch,
                    expected: ExpectedHead::Present {
                        version: restored.version,
                        epoch: restored.manifest.epoch,
                        generation: restored.manifest.generation,
                    },
                    mailbox_cursor: restored.manifest.mailbox_cursor,
                    balance,
                    applied_turns,
                    audit_blob,
                    envelope,
                })
            }
        }
    }

    /// Execute one non-reentrant durable turn with speculative rollback on handler or commit error.
    fn apply_delta(
        &mut self,
        cp: &BucketCheckpointer<FsBucket>,
        op_id: [u8; 32],
        delta: i64,
        outbox_intent: Option<u64>,
        c: &AtomicBool,
    ) -> Result<i64, BucketError> {
        if let Some(&cached_reply) = self.envelope.dedupe.get(&op_id) {
            return Ok(cached_reply);
        }
        let next_balance = self
            .balance
            .checked_add(delta)
            .filter(|&b| b >= 0)
            .ok_or(BucketError::InvalidRequest("overdraft rejected"))?;
        let next_turns = self.applied_turns + 1;
        let next_cursor = self.mailbox_cursor + 1;
        let mut next_audit = self.audit_blob.clone();
        next_audit.extend_from_slice(&delta.to_be_bytes());

        let mut next_env = self.envelope.clone();
        next_env.dedupe.insert(op_id, next_balance);
        if let Some(intent_id) = outbox_intent {
            next_env.outbox.insert(intent_id, delta);
        }

        let fields = BTreeMap::from([
            (1u32, next_balance.to_be_bytes().to_vec()),
            (2u32, next_turns.to_be_bytes().to_vec()),
            (3u32, next_audit.clone()),
        ]);
        let dedupe_bytes = next_env.encode();
        let receipt = run(cp.commit_record(
            &self.tenant,
            self.actor,
            self.epoch,
            self.expected.clone(),
            op_id,
            self.schema,
            self.code,
            next_cursor,
            &dedupe_bytes,
            &fields,
            &req(c),
        ))?;

        // Publish in-memory state ONLY after confirmed bucket commit!
        self.balance = next_balance;
        self.applied_turns = next_turns;
        self.mailbox_cursor = next_cursor;
        self.audit_blob = next_audit;
        self.envelope = next_env;
        self.expected = ExpectedHead::Present {
            version: receipt.version,
            epoch: receipt.epoch,
            generation: receipt.generation,
        };
        Ok(self.balance)
    }

    fn settle_outbox(
        &mut self,
        cp: &BucketCheckpointer<FsBucket>,
        op_id: [u8; 32],
        intent_id: u64,
        c: &AtomicBool,
    ) -> Result<(), BucketError> {
        let mut next_env = self.envelope.clone();
        next_env.outbox.remove(&intent_id);
        let fields = BTreeMap::from([
            (1u32, self.balance.to_be_bytes().to_vec()),
            (2u32, self.applied_turns.to_be_bytes().to_vec()),
            (3u32, self.audit_blob.clone()),
        ]);
        let receipt = run(cp.commit_record(
            &self.tenant,
            self.actor,
            self.epoch,
            self.expected.clone(),
            op_id,
            self.schema,
            self.code,
            self.mailbox_cursor,
            &next_env.encode(),
            &fields,
            &req(c),
        ))?;
        self.envelope = next_env;
        self.expected = ExpectedHead::Present {
            version: receipt.version,
            epoch: receipt.epoch,
            generation: receipt.generation,
        };
        Ok(())
    }
}

#[test]
fn e2e_supervised_durable_actor_turn_loop_dedupe_passivation_and_split_brain_failover() {
    let dir = tempfile::tempdir().unwrap();
    let cp = BucketCheckpointer::new(
        FsBucket::open(dir.path()).unwrap(),
        CheckpointPolicy {
            chunk_bytes: 16,
            max_state_bytes: 4096,
            chunk_put_attempts: 3,
        },
    )
    .unwrap();
    let c = AtomicBool::new(false);
    let actor = [0xA1; 16];
    let schema = [0x11; 32];
    let code = [0x22; 32];

    // 1. Cold provision under epoch 1 and run deposit(+100) with outbox intent #7.
    let mut node1 = DurableAccountInstance::activate_or_provision(
        &cp,
        "bank-prod",
        actor,
        1,
        [1u8; 32],
        schema,
        code,
        &c,
    )
    .unwrap();
    assert_eq!(
        node1.apply_delta(&cp, [10u8; 32], 100, Some(7), &c).unwrap(),
        100
    );

    // 2. Duplicate message replay in-memory returns original 100 without advancing generation.
    let head_after_t1 = run(cp.load_head("bank-prod", actor, &req(&c)))
        .unwrap()
        .unwrap();
    assert_eq!(head_after_t1.manifest.generation, 1);
    assert_eq!(
        node1.apply_delta(&cp, [10u8; 32], 100, Some(7), &c).unwrap(),
        100
    );
    assert_eq!(
        run(cp.load_head("bank-prod", actor, &req(&c)))
            .unwrap()
            .unwrap()
            .manifest
            .generation,
        1
    );

    // 3. Speculative overdraft turn (-500) fails before commit; in-memory state stays at 100.
    assert!(node1.apply_delta(&cp, [11u8; 32], -500, None, &c).is_err());
    assert_eq!(node1.balance, 100);
    assert_eq!(node1.applied_turns, 1);

    // 4. Passivate node1, wake under epoch 2, verify duplicate replay STILL dedupes from bucket!
    drop(node1);
    let mut node1_revived = DurableAccountInstance::activate_or_provision(
        &cp,
        "bank-prod",
        actor,
        2,
        [20u8; 32],
        schema,
        code,
        &c,
    )
    .unwrap();
    assert_eq!(node1_revived.balance, 100);
    assert_eq!(node1_revived.envelope.outbox.get(&7), Some(&100));
    assert_eq!(
        node1_revived
            .apply_delta(&cp, [10u8; 32], 100, Some(7), &c)
            .unwrap(),
        100
    );

    // Settle outbox intent #7 and apply deposit(+250) -> balance 350.
    node1_revived
        .settle_outbox(&cp, [21u8; 32], 7, &c)
        .unwrap();
    assert!(node1_revived.envelope.outbox.is_empty());
    assert_eq!(
        node1_revived
            .apply_delta(&cp, [22u8; 32], 250, None, &c)
            .unwrap(),
        350
    );

    // 5. Split-brain failover: Node 2 takes over under epoch 3 while node1_revived stays alive!
    let mut node2 = DurableAccountInstance::activate_or_provision(
        &cp,
        "bank-prod",
        actor,
        3,
        [30u8; 32],
        schema,
        code,
        &c,
    )
    .unwrap();
    assert_eq!(node2.balance, 350);

    // Node 1's zombie write is fenced at the bucket CAS boundary!
    assert_eq!(
        node1_revived.apply_delta(&cp, [99u8; 32], 999, None, &c),
        Err(BucketError::Remote(RemoteError::Conflict))
    );

    // Node 2 commits withdraw(-50) -> balance 300.
    assert_eq!(
        node2.apply_delta(&cp, [31u8; 32], -50, None, &c).unwrap(),
        300
    );

    // Cold read-only restore verifies final balance = 300, applied_turns = 3, audit_blob = 24 bytes.
    let (_, final_fields) = run(cp.restore_record(
        "bank-prod",
        actor,
        RestoreGuard {
            expected_schema: schema,
            expected_code: Some(code),
            min_epoch: 3,
            allow_inactive_seed: false,
        },
        |_| Ok(()),
        &req(&c),
    ))
    .unwrap()
    .unwrap();
    assert_eq!(
        i64::from_be_bytes(final_fields[&1].as_slice().try_into().unwrap()),
        300
    );
    assert_eq!(
        u64::from_be_bytes(final_fields[&2].as_slice().try_into().unwrap()),
        3
    );
    assert_eq!(final_fields[&3].len(), 24);
}

// ============================================================================
// 2. Copy-on-Write (`cow::Image`) page staging -> BucketCheckpointer + Fork
// ============================================================================

struct SyncBucketChunkBridge<'a> {
    tenant_chunks: TenantChunks<'a, FsBucket>,
    cancelled: &'a AtomicBool,
}

impl ChunkStore for SyncBucketChunkBridge<'_> {
    fn put_verified(&self, bytes: &[u8]) -> io::Result<String> {
        run(self.tenant_chunks.put(bytes, req(self.cancelled)))
            .map_err(|e| io::Error::other(format!("{e:?}")))
    }

    fn get_verified(&self, id: &str) -> io::Result<Vec<u8>> {
        self.get_verified_bounded(id, usize::MAX)
    }

    fn get_verified_bounded(&self, id: &str, limit: usize) -> io::Result<Vec<u8>> {
        run(self.tenant_chunks.get(id, limit, req(self.cancelled)))
            .map_err(|e| io::Error::other(format!("{e:?}")))
    }
}

#[test]
fn e2e_cow_image_staging_and_bucket_fork_share_immutable_chunks() {
    let dir = tempfile::tempdir().unwrap();
    let cp = BucketCheckpointer::new(
        FsBucket::open(dir.path()).unwrap(),
        CheckpointPolicy {
            chunk_bytes: 256,
            max_state_bytes: 8192,
            chunk_put_attempts: 2,
        },
    )
    .unwrap();
    let c = AtomicBool::new(false);
    let tenant = "cow-tenant";
    let parent_id = [1u8; 16];
    let child_id = [2u8; 16];
    let schema = [5u8; 32];
    let code = [6u8; 32];

    // 16 distinct 256-byte pages = 4096 bytes.
    let mut initial_bytes = vec![0u8; 4096];
    for page in 0..16 {
        for off in 0..256 {
            initial_bytes[page * 256 + off] = ((page * 17 + off) & 0xff) as u8;
        }
    }

    let bridge = SyncBucketChunkBridge {
        tenant_chunks: TenantChunks::new(&cp.transport, tenant).unwrap(),
        cancelled: &c,
    };
    let parent_img = Image::new(&bridge, &initial_bytes, 256, 4096).unwrap();
    let staged_ids = parent_img.stage().unwrap();
    assert_eq!(staged_ids.len(), 16);

    let p_receipt = run(cp.commit(
        CommitParams {
            tenant,
            actor: parent_id,
            epoch: 1,
            expected: ExpectedHead::Absent,
            operation_id: [1u8; 32],
            schema,
            code,
            mailbox_cursor: 4,
            dedupe_outbox: b"",
            state: &initial_bytes,
        },
        &req(&c),
    ))
    .unwrap();

    let chunk_dir = dir
        .path()
        .join("objects")
        .join("tenants")
        .join(tenant)
        .join("chunks");
    assert_eq!(fs::read_dir(&chunk_dir).unwrap().count(), 16);

    // Fork parent into child -> zero new chunk files written!
    let _seed: LoadedHead = run(cp.fork_data_only(
        tenant,
        parent_id,
        &p_receipt.version,
        1,
        1,
        child_id,
        |_| Ok(()),
        &req(&c),
    ))
    .unwrap();
    assert_eq!(fs::read_dir(&chunk_dir).unwrap().count(), 16);

    // Activate child and mutate 12 bytes spanning the boundary between page 7 and page 8.
    let guard = RestoreGuard {
        expected_schema: schema,
        expected_code: Some(code),
        min_epoch: 0,
        allow_inactive_seed: false,
    };
    let child_restored = run(cp.activate_and_restore(
        tenant,
        child_id,
        1,
        [2u8; 32],
        guard,
        |_| Ok(()),
        &req(&c),
    ))
    .unwrap()
    .unwrap();

    let mut child_bytes = child_restored.state.clone();
    let patch = b"CROSS-PAGE!!";
    let offset = 7 * 256 + 250;
    child_bytes[offset..offset + patch.len()].copy_from_slice(patch);

    let mut child_img = parent_img.fork();
    child_img.write(offset, patch).unwrap();
    assert_eq!(child_img.stage().unwrap().len(), 16);

    run(cp.commit(
        CommitParams {
            tenant,
            actor: child_id,
            epoch: 1,
            expected: ExpectedHead::Present {
                version: child_restored.version,
                epoch: 1,
                generation: 2,
            },
            operation_id: [3u8; 32],
            schema,
            code,
            mailbox_cursor: 1,
            dedupe_outbox: b"",
            state: &child_bytes,
        },
        &req(&c),
    ))
    .unwrap();

    // Only 2 modified pages were added (16 + 2 = 18 physical chunk objects, vs 32 unshared)!
    assert_eq!(fs::read_dir(&chunk_dir).unwrap().count(), 18);

    // Both actors restore their exact independent 4096-byte images.
    assert_eq!(
        run(cp.restore(tenant, parent_id, guard, |_| Ok(()), &req(&c)))
            .unwrap()
            .unwrap()
            .state,
        initial_bytes
    );
    assert_eq!(
        run(cp.restore(tenant, child_id, guard, |_| Ok(()), &req(&c)))
            .unwrap()
            .unwrap()
            .state,
        child_bytes
    );
}

// ============================================================================
// 3. Explicit Fenced Schema V1 -> Schema V2 Upgrade Pipeline
// ============================================================================

#[test]
fn e2e_schema_v1_to_v2_fenced_migration_pipeline() {
    let dir = tempfile::tempdir().unwrap();
    let cp = BucketCheckpointer::new(
        FsBucket::open(dir.path()).unwrap(),
        CheckpointPolicy {
            chunk_bytes: 32,
            max_state_bytes: 2048,
            chunk_put_attempts: 2,
        },
    )
    .unwrap();
    let c = AtomicBool::new(false);
    let actor = [0x77; 16];
    let schema_v1 = [1u8; 32];
    let code_v1 = [10u8; 32];
    let schema_v2 = [2u8; 32];
    let code_v2 = [20u8; 32];

    let v1_fields = BTreeMap::from([
        (1u32, 42i64.to_be_bytes().to_vec()),
        (2u32, b"legacy-counter".to_vec()),
    ]);
    let v1_receipt = run(cp.commit_record(
        "mig-tenant",
        actor,
        1,
        ExpectedHead::Absent,
        [1u8; 32],
        schema_v1,
        code_v1,
        8,
        b"dedupe-v1",
        &v1_fields,
        &req(&c),
    ))
    .unwrap();

    // Direct activation under SCHEMA_V2 must fail closed without mutating storage!
    let v2_guard = RestoreGuard {
        expected_schema: schema_v2,
        expected_code: Some(code_v2),
        min_epoch: 1,
        allow_inactive_seed: false,
    };
    assert_eq!(
        run(cp.activate_and_restore(
            "mig-tenant",
            actor,
            2,
            [2u8; 32],
            v2_guard,
            |_| Ok(()),
            &req(&c),
        )),
        Err(BucketError::SchemaMismatch {
            expected: schema_v2,
            actual: schema_v1,
        })
    );

    // Step 1 of migration: fence V1 under epoch = 2 using explicit V1 migration guard.
    let v1_fenced = run(cp.activate_and_restore(
        "mig-tenant",
        actor,
        2,
        [3u8; 32],
        RestoreGuard {
            expected_schema: schema_v1,
            expected_code: Some(code_v1),
            min_epoch: 1,
            allow_inactive_seed: false,
        },
        |_| Ok(()),
        &req(&c),
    ))
    .unwrap()
    .unwrap();

    // Old V1 runner holding v1_receipt.version is now fenced out!
    assert_eq!(
        run(cp.commit_record(
            "mig-tenant",
            actor,
            1,
            ExpectedHead::Present {
                version: v1_receipt.version,
                epoch: 1,
                generation: 1,
            },
            [4u8; 32],
            schema_v1,
            code_v1,
            9,
            b"dedupe-v1",
            &v1_fields,
            &req(&c),
        )),
        Err(BucketError::Remote(RemoteError::Conflict))
    );

    // Step 2 of migration: transform V1 -> V2 record (preserving cursor & dedupe) and commit V2.
    let mut migrated_fields = state::decode(&v1_fenced.state).unwrap();
    let count = i64::from_be_bytes(migrated_fields[&1].as_slice().try_into().unwrap());
    migrated_fields.insert(3u32, (count * 10).to_be_bytes().to_vec());

    let v2_commit = run(cp.commit_record(
        "mig-tenant",
        actor,
        2,
        ExpectedHead::Present {
            version: v1_fenced.version,
            epoch: 2,
            generation: v1_fenced.manifest.generation,
        },
        [5u8; 32],
        schema_v2,
        code_v2,
        v1_fenced.manifest.mailbox_cursor,
        &v1_fenced.manifest.dedupe_outbox,
        &migrated_fields,
        &req(&c),
    ))
    .unwrap();
    assert_eq!(v2_commit.generation, 3);

    // V2 runtime now restores cleanly with preserved cursor/dedupe and migrated field 3!
    let (v2_head, restored_v2) =
        run(cp.restore_record("mig-tenant", actor, v2_guard, |_| Ok(()), &req(&c)))
            .unwrap()
            .unwrap();
    assert_eq!(v2_head.manifest.mailbox_cursor, 8);
    assert_eq!(v2_head.manifest.dedupe_outbox, b"dedupe-v1");
    assert_eq!(
        i64::from_be_bytes(restored_v2[&3].as_slice().try_into().unwrap()),
        420
    );
}

// ============================================================================
// 4. Multi-Tenant Concurrent Readers/Writers & 5-Phase Subprocess Crash Matrix
// ============================================================================

fn deterministic_payload(tenant_idx: usize, actor_idx: usize, turn: u64) -> Vec<u8> {
    let mut out = Vec::with_capacity(48);
    for k in 0..6u64 {
        let word = ((tenant_idx as u64) << 48)
            | ((actor_idx as u64) << 32)
            | (turn << 8)
            | k;
        out.extend_from_slice(&word.to_be_bytes());
    }
    out
}

#[test]
fn e2e_multitenant_concurrent_readers_and_writers_never_observe_torn_state() {
    let dir = tempfile::tempdir().unwrap();
    let cp = BucketCheckpointer::new(
        FsBucket::open(dir.path()).unwrap(),
        CheckpointPolicy {
            chunk_bytes: 16,
            max_state_bytes: 1024,
            chunk_put_attempts: 3,
        },
    )
    .unwrap();
    let c = AtomicBool::new(false);
    let schema = [0x33; 32];
    let code = [0x44; 32];
    let tenants = ["tenant-0", "tenant-1", "tenant-2", "tenant-3"];
    let done = AtomicBool::new(false);
    let start = Barrier::new(tenants.len() * 3 + tenants.len());

    std::thread::scope(|scope| {
        // 12 writer threads: one exclusive owner per (tenant, actor).
        for (ti, &tenant) in tenants.iter().enumerate() {
            for ai in 0..3usize {
                let cp_ref = &cp;
                let c_ref = &c;
                let start_ref = &start;
                scope.spawn(move || {
                    let mut actor = [0u8; 16];
                    actor[0] = ti as u8;
                    actor[1] = ai as u8;
                    let mut expected = ExpectedHead::Absent;
                    start_ref.wait();
                    for turn in 1..=10u64 {
                        let mut op = [0u8; 32];
                        op[0] = ti as u8;
                        op[1] = ai as u8;
                        op[2..10].copy_from_slice(&turn.to_be_bytes());
                        let payload = deterministic_payload(ti, ai, turn);
                        let receipt = run(cp_ref.commit(
                            CommitParams {
                                tenant,
                                actor,
                                epoch: 1,
                                expected,
                                operation_id: op,
                                schema,
                                code,
                                mailbox_cursor: turn,
                                dedupe_outbox: &turn.to_be_bytes(),
                                state: &payload,
                            },
                            &req(c_ref),
                        ))
                        .unwrap();
                        assert_eq!(receipt.generation, turn);
                        expected = ExpectedHead::Present {
                            version: receipt.version,
                            epoch: 1,
                            generation: turn,
                        };
                    }
                });
            }
        }

        // 4 continuous reader threads verifying monotonicity and exact chunk integrity.
        for (ti, &tenant) in tenants.iter().enumerate() {
            let cp_ref = &cp;
            let c_ref = &c;
            let done_ref = &done;
            let start_ref = &start;
            scope.spawn(move || {
                let guard = RestoreGuard {
                    expected_schema: schema,
                    expected_code: Some(code),
                    min_epoch: 1,
                    allow_inactive_seed: false,
                };
                let mut high_water = [0u64; 3];
                start_ref.wait();
                while !done_ref.load(Ordering::Acquire) {
                    let mut all_finished = true;
                    for (ai, seen) in high_water.iter_mut().enumerate() {
                        let mut actor = [0u8; 16];
                        actor[0] = ti as u8;
                        actor[1] = ai as u8;
                        if let Some(restored) =
                            run(cp_ref.restore(tenant, actor, guard, |_| Ok(()), &req(c_ref)))
                                .unwrap()
                        {
                            let turn = restored.manifest.mailbox_cursor;
                            assert!(turn >= *seen, "non-monotonic read observed");
                            assert_eq!(restored.manifest.generation, turn);
                            assert_eq!(
                                restored.state,
                                deterministic_payload(ti, ai, turn)
                            );
                            *seen = turn;
                        }
                        if *seen < 10 {
                            all_finished = false;
                        }
                    }
                    if all_finished {
                        break;
                    }
                    std::thread::yield_now();
                }
            });
        }

        // Wait until all 12 actors reach turn 10, then signal any remaining readers.
        loop {
            let mut complete = true;
            for (ti, &tenant) in tenants.iter().enumerate() {
                for ai in 0..3usize {
                    let mut actor = [0u8; 16];
                    actor[0] = ti as u8;
                    actor[1] = ai as u8;
                    let head = run(cp.load_head(tenant, actor, &req(&c))).unwrap();
                    if head.is_none_or(|h| h.manifest.generation < 10) {
                        complete = false;
                    }
                }
            }
            if complete {
                done.store(true, Ordering::Release);
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    });
}

#[test]
fn five_phase_crash_matrix_child() {
    let Ok(root) = std::env::var("ATTO_E2E_CRASH_ROOT") else {
        return;
    };
    let phase = std::env::var("ATTO_E2E_CRASH_PHASE").unwrap();
    let root_path = Path::new(&root);
    let cp = BucketCheckpointer::new(
        FsBucket::open(root_path).unwrap(),
        CheckpointPolicy {
            chunk_bytes: 4,
            max_state_bytes: 512,
            chunk_put_attempts: 2,
        },
    )
    .unwrap();
    let c = AtomicBool::new(false);
    let parent = [1u8; 16];
    let child = [2u8; 16];
    let head = run(cp.load_head("matrix-t", parent, &req(&c)))
        .unwrap()
        .unwrap();

    match phase.as_str() {
        "mid_chunk_upload" => {
            // Write only 1 of 2 new chunks, then die abruptly.
            let k1 = chunk_key("matrix-t", &hex_encode(&sha256_bytes(b"NEW1"))).unwrap();
            let _ = run(ConditionalTransport::create(
                &cp.transport,
                &k1,
                b"NEW1",
                req(&c),
            ))
            .unwrap();
        }
        "staged_temp_before_rename" => {
            // Write both new chunks AND leave an orphan file inside staging/, then die before rename.
            for part in [b"NEW1".as_slice(), b"NEW2".as_slice()] {
                let k = chunk_key("matrix-t", &hex_encode(&sha256_bytes(part))).unwrap();
                let _ = run(ConditionalTransport::create(
                    &cp.transport,
                    &k,
                    part,
                    req(&c),
                ))
                .unwrap();
            }
            fs::write(root_path.join("staging").join("orphan.tmp"), b"half-manifest").unwrap();
        }
        "after_manifest_cas" => {
            run(cp.commit(
                CommitParams {
                    tenant: "matrix-t",
                    actor: parent,
                    epoch: 2,
                    expected: head.as_expected(),
                    operation_id: [55u8; 32],
                    schema: [2u8; 32],
                    code: [3u8; 32],
                    mailbox_cursor: 2,
                    dedupe_outbox: b"committed",
                    state: b"NEW1NEW2",
                },
                &req(&c),
            ))
            .unwrap();
        }
        "before_fork_publish" => {
            // Verify parent chunks as fork_data_only does, leave staging garbage, die before child head publish.
            let _ = head_key("matrix-t", child).unwrap();
            fs::write(root_path.join("staging").join("fork.tmp"), b"partial-seed").unwrap();
        }
        "after_fork_publish" => {
            run(cp.fork_data_only(
                "matrix-t",
                parent,
                &head.version,
                head.manifest.epoch,
                head.manifest.generation,
                child,
                |_| Ok(()),
                &req(&c),
            ))
            .unwrap();
        }
        other => panic!("unknown crash phase {other}"),
    }
    std::process::exit(79);
}

#[test]
fn e2e_five_phase_subprocess_crash_matrix() {
    let guard = RestoreGuard {
        expected_schema: [2u8; 32],
        expected_code: Some([3u8; 32]),
        min_epoch: 1,
        allow_inactive_seed: false,
    };

    for phase in [
        "mid_chunk_upload",
        "staged_temp_before_rename",
        "after_manifest_cas",
        "before_fork_publish",
        "after_fork_publish",
    ] {
        let dir = tempfile::tempdir().unwrap();
        let policy = CheckpointPolicy {
            chunk_bytes: 4,
            max_state_bytes: 512,
            chunk_put_attempts: 2,
        };
        let cp = BucketCheckpointer::new(FsBucket::open(dir.path()).unwrap(), policy).unwrap();
        let c = AtomicBool::new(false);
        let parent = [1u8; 16];
        let child = [2u8; 16];

        run(cp.commit(
            CommitParams {
                tenant: "matrix-t",
                actor: parent,
                epoch: 1,
                expected: ExpectedHead::Absent,
                operation_id: [11u8; 32],
                schema: [2u8; 32],
                code: [3u8; 32],
                mailbox_cursor: 1,
                dedupe_outbox: b"init",
                state: b"OLD1OLD2",
            },
            &req(&c),
        ))
        .unwrap();

        let status = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "five_phase_crash_matrix_child", "--nocapture"])
            .env("ATTO_E2E_CRASH_ROOT", dir.path())
            .env("ATTO_E2E_CRASH_PHASE", phase)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(79));

        let reopened =
            BucketCheckpointer::new(FsBucket::open(dir.path()).unwrap(), policy).unwrap();
        let restored_parent =
            run(reopened.restore("matrix-t", parent, guard, |_| Ok(()), &req(&c)))
                .unwrap()
                .unwrap();

        match phase {
            "mid_chunk_upload" | "staged_temp_before_rename" => {
                assert_eq!(restored_parent.state, b"OLD1OLD2");
                assert_eq!(restored_parent.manifest.generation, 1);
                // Verify leftover staging files never block subsequent commits!
                let follow_up = run(reopened.commit(
                    CommitParams {
                        tenant: "matrix-t",
                        actor: parent,
                        epoch: 2,
                        expected: ExpectedHead::Present {
                            version: restored_parent.version,
                            epoch: 1,
                            generation: 1,
                        },
                        operation_id: [66u8; 32],
                        schema: [2u8; 32],
                        code: [3u8; 32],
                        mailbox_cursor: 2,
                        dedupe_outbox: b"recovered",
                        state: b"REC1REC2",
                    },
                    &req(&c),
                ))
                .unwrap();
                assert_eq!(follow_up.generation, 2);
            }
            "after_manifest_cas" => {
                assert_eq!(restored_parent.state, b"NEW1NEW2");
                assert_eq!(restored_parent.manifest.generation, 2);
                assert_eq!(restored_parent.manifest.epoch, 2);
            }
            "before_fork_publish" => {
                assert_eq!(restored_parent.state, b"OLD1OLD2");
                assert_eq!(
                    run(reopened.load_head("matrix-t", child, &req(&c))).unwrap(),
                    None
                );
            }
            "after_fork_publish" => {
                assert_eq!(restored_parent.state, b"OLD1OLD2");
                let child_seed = run(reopened.load_head("matrix-t", child, &req(&c)))
                    .unwrap()
                    .unwrap();
                assert_eq!(child_seed.manifest.epoch, 0);
                assert_eq!(child_seed.manifest.generation, 1);
                let activated_child = run(reopened.activate_and_restore(
                    "matrix-t",
                    child,
                    1,
                    [77u8; 32],
                    RestoreGuard {
                        min_epoch: 0,
                        ..guard
                    },
                    |_| Ok(()),
                    &req(&c),
                ))
                .unwrap()
                .unwrap();
                assert_eq!(activated_child.state, b"OLD1OLD2");
            }
            _ => unreachable!(),
        }
    }
}

// ============================================================================
// 5. Full AWS S3 SDK HTTP/1.1 Wire-Protocol & SigV4 E2E Suite (`--features s3-sdk`)
// ============================================================================

#[cfg(feature = "s3-sdk")]
mod s3_wire_e2e {
    use super::*;
    use atto_durable_checkpoint_poc::{digest, s3_sdk::SdkTransport};
    use aws_sdk_s3::{
        config::{BehaviorVersion, Credentials, Region},
        primitives::SdkBody,
        Client,
    };
    use aws_smithy_runtime_api::{
        client::http::{
            http_client_fn, HttpConnector, HttpConnectorFuture, SharedHttpConnector,
        },
        http::{Request as SmithyRequest, Response as SmithyResponse, StatusCode},
    };
    use std::{collections::VecDeque, sync::Mutex};

    #[derive(Clone, Copy, Debug)]
    enum WireFault {
        StatusBeforeCommit(u16),
        StatusAfterCommit(u16),
        WeakEtagOnPut,
        TruncatedContentLengthOnGet,
        CorruptBodyBitFlipOnGet,
    }

    #[derive(Debug, Default)]
    struct WireState {
        objects: BTreeMap<String, (String, Vec<u8>)>,
        faults: VecDeque<WireFault>,
        signed_requests: usize,
        put_if_none_match: usize,
        put_if_match: usize,
    }

    #[derive(Clone, Debug, Default)]
    struct InProcessS3Server {
        state: Arc<Mutex<WireState>>,
    }

    impl InProcessS3Server {
        fn inject(&self, fault: WireFault) {
            self.state.lock().unwrap().faults.push_back(fault);
        }

        fn stats(&self) -> (usize, usize, usize, usize) {
            let s = self.state.lock().unwrap();
            (
                s.signed_requests,
                s.put_if_none_match,
                s.put_if_match,
                s.objects.len(),
            )
        }
    }

    fn resp(code: u16, body: Vec<u8>, headers: &[(&'static str, String)]) -> SmithyResponse {
        let mut r =
            SmithyResponse::new(StatusCode::try_from(code).unwrap(), SdkBody::from(body));
        for (k, v) in headers {
            r.headers_mut().insert(*k, v.clone());
        }
        r
    }

    fn s3_error_xml(code: u16, name: &str) -> SmithyResponse {
        let xml = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Error><Code>{name}</Code><Message>{name}</Message></Error>"
        );
        let len = xml.len().to_string();
        resp(
            code,
            xml.into_bytes(),
            &[
                ("content-type", "application/xml".into()),
                ("content-length", len),
            ],
        )
    }

    impl HttpConnector for InProcessS3Server {
        fn call(&self, mut request: SmithyRequest) -> HttpConnectorFuture {
            let state = self.state.clone();
            HttpConnectorFuture::new(async move {
                // Verify real AWS SigV4 signing occurred on the wire!
                let auth = request.headers().get("authorization").unwrap_or("");
                if !auth.starts_with("AWS4-HMAC-SHA256 ")
                    || request.headers().get("x-amz-date").is_none()
                {
                    return Ok(s3_error_xml(403, "AccessDenied"));
                }

                let path = request.uri_mut().path().trim_start_matches('/').to_owned();
                let method = request.method().to_owned();
                let if_none_match = request.headers().get("if-none-match").map(str::to_owned);
                let if_match = request.headers().get("if-match").map(str::to_owned);
                let body_bytes = request.body().bytes().unwrap_or(&[]).to_vec();

                let mut s = state.lock().unwrap();
                s.signed_requests += 1;

                if let Some(WireFault::StatusBeforeCommit(code)) = s.faults.front().copied() {
                    s.faults.pop_front();
                    return Ok(s3_error_xml(code, "InjectedBeforeCommit"));
                }

                match method.as_str() {
                    "PUT" => {
                        if let Some(inm) = &if_none_match {
                            assert_eq!(inm, "*");
                            s.put_if_none_match += 1;
                            if s.objects.contains_key(&path) {
                                return Ok(s3_error_xml(412, "PreconditionFailed"));
                            }
                        } else if let Some(im) = &if_match {
                            s.put_if_match += 1;
                            match s.objects.get(&path) {
                                Some((etag, _)) if etag == im => {}
                                _ => return Ok(s3_error_xml(412, "PreconditionFailed")),
                            }
                        } else {
                            panic!("every durable-checkpoint S3 PUT must carry a conditional header!");
                        }

                        let etag = format!("\"{}\"", digest(&body_bytes));
                        s.objects.insert(path, (etag.clone(), body_bytes));

                        match s.faults.pop_front() {
                            Some(WireFault::StatusAfterCommit(code)) => {
                                Ok(s3_error_xml(code, "InjectedAfterCommit"))
                            }
                            Some(WireFault::WeakEtagOnPut) => {
                                Ok(resp(200, Vec::new(), &[("etag", "W/\"weak-tag\"".into())]))
                            }
                            Some(other) => {
                                s.faults.push_front(other);
                                Ok(resp(200, Vec::new(), &[("etag", etag)]))
                            }
                            None => Ok(resp(200, Vec::new(), &[("etag", etag)])),
                        }
                    }
                    "GET" => {
                        let Some((etag, bytes)) = s.objects.get(&path).cloned() else {
                            return Ok(s3_error_xml(404, "NoSuchKey"));
                        };
                        if matches!(
                            s.faults.front(),
                            Some(WireFault::TruncatedContentLengthOnGet)
                        ) {
                            s.faults.pop_front();
                            // Smithy's HTTP length-enforcement body detects mid-stream EOF as Retryable.
                            let bad_len = (bytes.len() + 1).to_string();
                            return Ok(resp(
                                200,
                                bytes,
                                &[("etag", etag), ("content-length", bad_len)],
                            ));
                        }
                        if matches!(
                            s.faults.front(),
                            Some(WireFault::CorruptBodyBitFlipOnGet)
                        ) {
                            s.faults.pop_front();
                            let mut tampered = bytes;
                            if let Some(first) = tampered.first_mut() {
                                *first ^= 0xff;
                            }
                            let len = tampered.len().to_string();
                            return Ok(resp(
                                200,
                                tampered,
                                &[("etag", etag), ("content-length", len)],
                            ));
                        }
                        let len = bytes.len().to_string();
                        Ok(resp(
                            200,
                            bytes,
                            &[("etag", etag), ("content-length", len)],
                        ))
                    }
                    other => panic!("unexpected S3 HTTP method {other}"),
                }
            })
        }
    }

    #[tokio::test]
    async fn e2e_aws_s3_sdk_wire_protocol_sigv4_conditional_cas_and_faults() {
        let server = InProcessS3Server::default();
        let connector = server.clone();
        let http_client = http_client_fn(move |_settings, _components| {
            SharedHttpConnector::new(connector.clone())
        });

        let conf = aws_sdk_s3::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new("us-east-1"))
            .credentials_provider(Credentials::new(
                "AKIA_ATTO_TEST",
                "atto-secret-test-key",
                None,
                None,
                "s3-wire-e2e",
            ))
            .endpoint_url("http://s3.local")
            .force_path_style(true)
            .http_client(http_client)
            .build();

        let transport = SdkTransport::new(Client::from_conf(conf), "durable-actors");
        let cp = BucketCheckpointer::new(
            transport,
            CheckpointPolicy {
                chunk_bytes: 8,
                max_state_bytes: 2048,
                chunk_put_attempts: 3,
            },
        )
        .unwrap();

        let c = AtomicBool::new(false);
        let actor = [0x42; 16];
        let child = [0x43; 16];
        let schema = [0xAA; 32];
        let code = [0xBB; 32];

        // 1. Inject HTTP 429 on first chunk upload + HTTP 503 AFTER manifest commits on server:
        //    chunk upload retries idempotently, and manifest publish reconciles via GET without a 2nd PUT!
        server.inject(WireFault::StatusBeforeCommit(429));
        server.inject(WireFault::StatusAfterCommit(503));

        let r1 = cp
            .commit(
                CommitParams {
                    tenant: "cloud-t1",
                    actor,
                    epoch: 1,
                    expected: ExpectedHead::Absent,
                    operation_id: [1u8; 32],
                    schema,
                    code,
                    mailbox_cursor: 7,
                    dedupe_outbox: b"s3-outbox-1",
                    state: b"aaaaaaaa12345678aaaaaaaa",
                },
                &req(&c),
            )
            .await
            .unwrap();
        assert_eq!(r1.generation, 1);
        assert_eq!(r1.chunk_count, 3);

        let (signed, inm, im, obj_count) = server.stats();
        assert!(signed >= 4);
        assert!(inm >= 3); // 2 unique chunks + 1 genesis manifest
        assert_eq!(im, 0);
        assert_eq!(obj_count, 3); // 2 unique chunks + 1 head manifest

        // 2. Update head using If-Match; reusing chunk "aaaaaaaa" triggers HTTP 412 -> GET verification!
        let r2 = cp
            .commit(
                CommitParams {
                    tenant: "cloud-t1",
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
                    mailbox_cursor: 8,
                    dedupe_outbox: b"",
                    state: b"aaaaaaaa87654321",
                },
                &req(&c),
            )
            .await
            .unwrap();
        assert_eq!(r2.generation, 2);
        assert_eq!(server.stats().2, 1); // 1 If-Match manifest update

        // 3. Stale writer presenting r1.version gets HTTP 412 -> BucketError::Remote(Conflict)!
        assert_eq!(
            cp.commit(
                CommitParams {
                    tenant: "cloud-t1",
                    actor,
                    epoch: 1,
                    expected: ExpectedHead::Present {
                        version: r1.version,
                        epoch: 1,
                        generation: 1,
                    },
                    operation_id: [3u8; 32],
                    schema,
                    code,
                    mailbox_cursor: 9,
                    dedupe_outbox: b"",
                    state: b"stale-s3",
                },
                &req(&c),
            )
            .await,
            Err(BucketError::Remote(RemoteError::Conflict))
        );

        // 4. HTTP 403 -> Unauthorized; Truncated Content-Length on GET -> Integrity; Weak ETag -> UnknownCommit.
        let guard = RestoreGuard {
            expected_schema: schema,
            expected_code: Some(code),
            min_epoch: 1,
            allow_inactive_seed: false,
        };
        server.inject(WireFault::StatusBeforeCommit(403));
        assert_eq!(
            cp.restore("cloud-t1", actor, guard, |_| Ok(()), &req(&c))
                .await,
            Err(BucketError::Remote(RemoteError::Unauthorized))
        );

        server.inject(WireFault::TruncatedContentLengthOnGet);
        assert_eq!(
            cp.restore("cloud-t1", actor, guard, |_| Ok(()), &req(&c))
                .await,
            Err(BucketError::Remote(RemoteError::Retryable))
        );

        server.inject(WireFault::CorruptBodyBitFlipOnGet);
        assert_eq!(
            cp.restore("cloud-t1", actor, guard, |_| Ok(()), &req(&c))
                .await,
            Err(BucketError::Remote(RemoteError::Integrity))
        );

        // 5. Fork actor over real S3 HTTP headers, then activate_and_restore child into epoch 1!
        let seed = cp
            .fork_data_only(
                "cloud-t1",
                actor,
                &r2.version,
                1,
                2,
                child,
                |_| Ok(()),
                &req(&c),
            )
            .await
            .unwrap();
        assert_eq!(seed.manifest.epoch, 0);

        let child_active = cp
            .activate_and_restore(
                "cloud-t1",
                child,
                1,
                [4u8; 32],
                RestoreGuard {
                    min_epoch: 0,
                    ..guard
                },
                |_| Ok(()),
                &req(&c),
            )
            .await
            .unwrap()
            .unwrap();
        assert_eq!(child_active.state, b"aaaaaaaa87654321");
        assert_eq!(child_active.manifest.epoch, 1);
        assert_eq!(child_active.manifest.generation, 2);

        // 6. Weak ETag returned by misbehaving proxy on manifest PUT -> treated as UnknownCommit
        //    on replace, and read-back reconciles strong ETag cleanly!
        server.inject(WireFault::WeakEtagOnPut);
        let r_reconciled = cp
            .commit(
                CommitParams {
                    tenant: "cloud-t1",
                    actor: child,
                    epoch: 1,
                    expected: ExpectedHead::Present {
                        version: child_active.version,
                        epoch: 1,
                        generation: 2,
                    },
                    operation_id: [5u8; 32],
                    schema,
                    code,
                    mailbox_cursor: 1,
                    dedupe_outbox: b"",
                    state: b"child-ok",
                },
                &req(&c),
            )
            .await
            .unwrap();
        assert_eq!(r_reconciled.generation, 3);
        assert_eq!(
            cp.restore("cloud-t1", child, guard, |_| Ok(()), &req(&c))
                .await
                .unwrap()
                .unwrap()
                .state,
            b"child-ok"
        );
    }
}
