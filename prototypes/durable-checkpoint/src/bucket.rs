//! End-to-end object/bucket checkpointing coordinator for `define durable actor`.
//!
//! Implements the two-phase commit and fenced restore contract from
//! `atto-platform-conformance/docs/architecture/durable-actor-object-storage.md`
//! and `atto-formal-verification/docs/durable-checkpoint/remote-manifest-cas.md`:
//!
//! 1. Tenant-isolated object keys (`tenants/<tenant>/chunks/<sha256>` and
//!    `tenants/<tenant>/actors/<actor-hex>/head`) plus cryptographic tenant binding
//!    inside the manifest bytes.
//! 2. Content-addressed SHA-256 chunk uploads via `If-None-Match: "*"` with bounded
//!    idempotent retries and `Create::Exists` read-back verification before any
//!    manifest publication.
//! 3. Versioned `ATCP\x00\x02` manifest publication via conditional CAS (`If-None-Match`
//!    on genesis/fork seed, `If-Match` on update), carrying a unique `operation_id`,
//!    actor ID, schema/code digests, ownership `epoch`, monotonic `generation`,
//!    `mailbox_cursor`, bounded `dedupe_outbox` state, total byte size, full-state
//!    SHA-256, ordered chunk references, and trailing envelope SHA-256.
//! 4. Ambiguous write (`UnknownCommit`) reconciliation without blind mutable retries.
//! 5. Verified restore and storage-fenced migration (`activate_and_restore`) that
//!    rotates the remote ETag under `new_epoch` before guest activation.
//! 6. State-only copy-on-write actor forks (`fork_data_only`) sharing immutable
//!    chunks under an inactive seed (`epoch = 0, generation = 1`).
use crate::{
    digest,
    remote::{Pending, RemoteChunks, RemoteError, Request},
    remote_manifest::{publish, Head, ManifestTransport, Version},
    retry::put_retry,
    s3::{ConditionalTransport, Create},
    state,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{self, Read},
};

pub const MAX_TENANT_LEN: usize = 64;
pub const MAX_CHUNKS: usize = 65_536;
pub const MAX_DEDUPE_OUTBOX_BYTES: usize = 64 * 1024;
/// Fixed header + max dedupe/outbox + max chunks + trailing checksum.
pub const MAX_MANIFEST_BYTES: usize = 256 + MAX_DEDUPE_OUTBOX_BYTES + MAX_CHUNKS * 32;

const MAGIC_V2: &[u8; 6] = b"ATCP\x00\x02";
const TENANT_DOMAIN: &[u8] = b"atto.checkpoint.tenant.v1:";
const ENVELOPE_DOMAIN: &[u8] = b"atto.bucket.manifest.v2:";

fn sub_req<'a>(req: &Request<'a>) -> Request<'a> {
    Request {
        deadline: req.deadline,
        cancelled: req.cancelled,
    }
}

pub fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

pub fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn hex_decode_32(hex: &str) -> Result<[u8; 32], BucketError> {
    if hex.len() != 64
        || !hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(BucketError::Remote(RemoteError::Integrity));
    }
    let mut out = [0u8; 32];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16)
            .map_err(|_| BucketError::Remote(RemoteError::Integrity))?;
    }
    Ok(out)
}

pub fn validate_tenant(tenant: &str) -> Result<(), BucketError> {
    if tenant.is_empty()
        || tenant.len() > MAX_TENANT_LEN
        || tenant == "."
        || tenant == ".."
        || !tenant
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
    {
        return Err(BucketError::InvalidNamespace);
    }
    Ok(())
}

pub fn tenant_digest(tenant: &str) -> Result<[u8; 32], BucketError> {
    validate_tenant(tenant)?;
    let mut hasher = Sha256::new();
    hasher.update(TENANT_DOMAIN);
    hasher.update(tenant.as_bytes());
    Ok(hasher.finalize().into())
}

pub fn chunk_key(tenant: &str, chunk_id: &str) -> Result<String, BucketError> {
    validate_tenant(tenant)?;
    let _ = hex_decode_32(chunk_id)?;
    Ok(format!("tenants/{tenant}/chunks/{chunk_id}"))
}

pub fn head_key(tenant: &str, actor: [u8; 16]) -> Result<String, BucketError> {
    validate_tenant(tenant)?;
    Ok(format!("tenants/{tenant}/actors/{}/head", hex_encode(&actor)))
}

#[derive(Debug, PartialEq, Eq)]
pub enum BucketError {
    InvalidNamespace,
    InvalidPolicy,
    InvalidRequest(&'static str),
    BudgetExceeded,
    EpochRegression { presented: u64, minimum: u64 },
    InactiveEpoch,
    SchemaMismatch { expected: [u8; 32], actual: [u8; 32] },
    CodeMismatch { expected: [u8; 32], actual: [u8; 32] },
    Unauthorized(String),
    MissingChunk { index: usize, digest: [u8; 32] },
    ChildOccupied,
    SourceStale,
    StateCodec(state::Error),
    Remote(RemoteError),
}

impl From<RemoteError> for BucketError {
    fn from(e: RemoteError) -> Self {
        Self::Remote(e)
    }
}

/// Tenant-scoped immutable content-addressed chunk adapter over any [`ConditionalTransport`].
pub struct TenantChunks<'a, T> {
    pub transport: &'a T,
    tenant: &'a str,
}

impl<'a, T> TenantChunks<'a, T> {
    pub fn new(transport: &'a T, tenant: &'a str) -> Result<Self, BucketError> {
        validate_tenant(tenant)?;
        Ok(Self { transport, tenant })
    }
}

impl<T: ConditionalTransport> RemoteChunks for TenantChunks<'_, T> {
    fn put<'a>(&'a self, bytes: &'a [u8], req: Request<'a>) -> Pending<'a, String> {
        Box::pin(async move {
            req.check()?;
            let id = digest(bytes);
            let key = format!("tenants/{}/chunks/{id}", self.tenant);
            match self.transport.create(&key, bytes, sub_req(&req)).await? {
                Create::Created => Ok(id),
                Create::Exists => {
                    let existing = self.transport.read(&key, bytes.len(), req).await?;
                    if existing != bytes {
                        return Err(RemoteError::Integrity);
                    }
                    Ok(id)
                }
            }
        })
    }

    fn get<'a>(&'a self, id: &'a str, max_bytes: usize, req: Request<'a>) -> Pending<'a, Vec<u8>> {
        Box::pin(async move {
            req.check()?;
            if id.len() != 64
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            {
                return Err(RemoteError::Integrity);
            }
            let key = format!("tenants/{}/chunks/{id}", self.tenant);
            let bytes = self.transport.read(&key, max_bytes, req).await?;
            if bytes.len() > max_bytes || digest(&bytes) != id {
                return Err(RemoteError::Integrity);
            }
            Ok(bytes)
        })
    }
}

/// Versioned remote bucket manifest (`ATCP\x00\x02`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BucketManifest {
    pub tenant_hash: [u8; 32],
    pub actor: [u8; 16],
    pub schema: [u8; 32],
    pub code: [u8; 32],
    pub operation_id: [u8; 32],
    pub epoch: u64,
    pub generation: u64,
    pub mailbox_cursor: u64,
    pub total_bytes: u64,
    pub state_checksum: [u8; 32],
    pub dedupe_outbox: Vec<u8>,
    pub chunks: Vec<[u8; 32]>,
}

fn invalid_manifest() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid bucket checkpoint manifest")
}

fn take<const N: usize>(r: &mut &[u8]) -> io::Result<[u8; N]> {
    let mut a = [0u8; N];
    r.read_exact(&mut a)?;
    Ok(a)
}

fn envelope_digest(payload: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(ENVELOPE_DOMAIN);
    hasher.update(payload);
    hasher.finalize().into()
}

impl BucketManifest {
    pub fn validate_invariants(&self) -> io::Result<()> {
        if self.generation == 0
            || self.chunks.len() > MAX_CHUNKS
            || self.dedupe_outbox.len() > MAX_DEDUPE_OUTBOX_BYTES
            || (self.total_bytes == 0) != self.chunks.is_empty()
        {
            return Err(invalid_manifest());
        }
        if self.epoch == 0 {
            // Inactive fork seed invariant: generation 1, cursor 0, zero operation_id, no pending effects.
            if self.generation != 1
                || self.mailbox_cursor != 0
                || self.operation_id != [0u8; 32]
                || !self.dedupe_outbox.is_empty()
            {
                return Err(invalid_manifest());
            }
        } else if self.operation_id == [0u8; 32] {
            return Err(invalid_manifest());
        }
        Ok(())
    }

    pub fn encode(&self) -> io::Result<Vec<u8>> {
        self.validate_invariants()?;
        let mut out = Vec::with_capacity(234 + self.dedupe_outbox.len() + self.chunks.len() * 32);
        out.extend_from_slice(MAGIC_V2);
        out.extend_from_slice(&self.tenant_hash);
        out.extend_from_slice(&self.actor);
        out.extend_from_slice(&self.schema);
        out.extend_from_slice(&self.code);
        out.extend_from_slice(&self.operation_id);
        out.extend_from_slice(&self.epoch.to_be_bytes());
        out.extend_from_slice(&self.generation.to_be_bytes());
        out.extend_from_slice(&self.mailbox_cursor.to_be_bytes());
        out.extend_from_slice(&self.total_bytes.to_be_bytes());
        out.extend_from_slice(&self.state_checksum);
        out.extend_from_slice(&(self.dedupe_outbox.len() as u32).to_be_bytes());
        out.extend_from_slice(&self.dedupe_outbox);
        out.extend_from_slice(&(self.chunks.len() as u32).to_be_bytes());
        for c in &self.chunks {
            out.extend_from_slice(c);
        }
        let checksum = envelope_digest(&out);
        out.extend_from_slice(&checksum);
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> io::Result<Self> {
        if bytes.len() < 234 || bytes.len() > MAX_MANIFEST_BYTES {
            return Err(invalid_manifest());
        }
        let (body, checksum_slice) = bytes.split_at(bytes.len() - 32);
        if envelope_digest(body) != checksum_slice {
            return Err(invalid_manifest());
        }
        let mut r = body;
        if &take::<6>(&mut r)? != MAGIC_V2 {
            return Err(invalid_manifest());
        }
        let tenant_hash = take::<32>(&mut r)?;
        let actor = take::<16>(&mut r)?;
        let schema = take::<32>(&mut r)?;
        let code = take::<32>(&mut r)?;
        let operation_id = take::<32>(&mut r)?;
        let epoch = u64::from_be_bytes(take::<8>(&mut r)?);
        let generation = u64::from_be_bytes(take::<8>(&mut r)?);
        let mailbox_cursor = u64::from_be_bytes(take::<8>(&mut r)?);
        let total_bytes = u64::from_be_bytes(take::<8>(&mut r)?);
        let state_checksum = take::<32>(&mut r)?;
        let dedupe_len = u32::from_be_bytes(take::<4>(&mut r)?) as usize;
        if dedupe_len > MAX_DEDUPE_OUTBOX_BYTES || r.len() < dedupe_len + 4 {
            return Err(invalid_manifest());
        }
        let dedupe_outbox = r[..dedupe_len].to_vec();
        r = &r[dedupe_len..];
        let chunk_count = u32::from_be_bytes(take::<4>(&mut r)?) as usize;
        if chunk_count > MAX_CHUNKS || r.len() != chunk_count * 32 {
            return Err(invalid_manifest());
        }
        let mut chunks = Vec::with_capacity(chunk_count);
        for _ in 0..chunk_count {
            chunks.push(take::<32>(&mut r)?);
        }
        let manifest = Self {
            tenant_hash,
            actor,
            schema,
            code,
            operation_id,
            epoch,
            generation,
            mailbox_cursor,
            total_bytes,
            state_checksum,
            dedupe_outbox,
            chunks,
        };
        manifest.validate_invariants()?;
        Ok(manifest)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CheckpointPolicy {
    pub chunk_bytes: usize,
    pub max_state_bytes: usize,
    pub chunk_put_attempts: usize,
}

impl Default for CheckpointPolicy {
    fn default() -> Self {
        Self {
            chunk_bytes: 64 * 1024,
            max_state_bytes: state::MAX_BYTES,
            chunk_put_attempts: 3,
        }
    }
}

impl CheckpointPolicy {
    pub fn validate(&self) -> Result<(), BucketError> {
        if self.chunk_bytes == 0
            || self.max_state_bytes == 0
            || self.max_state_bytes.div_ceil(self.chunk_bytes) > MAX_CHUNKS
            || self.chunk_put_attempts == 0
            || self.chunk_put_attempts > 32
        {
            return Err(BucketError::InvalidPolicy);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExpectedHead {
    Absent,
    Present {
        version: Version,
        epoch: u64,
        generation: u64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadedHead {
    pub version: Version,
    pub manifest: BucketManifest,
}

impl LoadedHead {
    pub fn as_expected(&self) -> ExpectedHead {
        ExpectedHead::Present {
            version: self.version.clone(),
            epoch: self.manifest.epoch,
            generation: self.manifest.generation,
        }
    }
}

pub struct CommitParams<'a> {
    pub tenant: &'a str,
    pub actor: [u8; 16],
    pub epoch: u64,
    pub expected: ExpectedHead,
    pub operation_id: [u8; 32],
    pub schema: [u8; 32],
    pub code: [u8; 32],
    pub mailbox_cursor: u64,
    pub dedupe_outbox: &'a [u8],
    pub state: &'a [u8],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitReceipt {
    pub version: Version,
    pub epoch: u64,
    pub generation: u64,
    pub operation_id: [u8; 32],
    pub chunk_count: usize,
    pub state_bytes: u64,
    pub state_checksum: [u8; 32],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReconcileOutcome {
    /// Head is absent; the ambiguous genesis commit definitely did not land.
    NotCommittedAbsent,
    /// Head is still at a strictly older `(epoch, generation)` than our attempt.
    NotCommittedPrior(LoadedHead),
    /// Head carries our exact `operation_id`, `(actor, epoch, generation)` and verified digest.
    Committed(CommitReceipt),
    /// Head has advanced to another operation at `>=` generation/epoch; our operation
    /// may have committed and been superseded, or lost a race (`remote-manifest-cas.md`).
    SupersededOrAmbiguous(LoadedHead),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RestoreGuard {
    pub expected_schema: [u8; 32],
    pub expected_code: Option<[u8; 32]>,
    pub min_epoch: u64,
    pub allow_inactive_seed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestoredActor {
    pub version: Version,
    pub manifest: BucketManifest,
    pub state: Vec<u8>,
}

pub struct BucketCheckpointer<T> {
    pub transport: T,
    policy: CheckpointPolicy,
}

impl<T: ConditionalTransport + ManifestTransport> BucketCheckpointer<T> {
    pub fn new(transport: T, policy: CheckpointPolicy) -> Result<Self, BucketError> {
        policy.validate()?;
        Ok(Self { transport, policy })
    }

    pub fn policy(&self) -> CheckpointPolicy {
        self.policy
    }

    /// Read and cryptographically validate the actor's current manifest head in `tenant`.
    pub async fn load_head(
        &self,
        tenant: &str,
        actor: [u8; 16],
        req: &Request<'_>,
    ) -> Result<Option<LoadedHead>, BucketError> {
        let want_tenant = tenant_digest(tenant)?;
        let key = head_key(tenant, actor)?;
        let Some(Head { version, bytes }) =
            ManifestTransport::read(&self.transport, &key, MAX_MANIFEST_BYTES, sub_req(req)).await?
        else {
            return Ok(None);
        };
        let manifest =
            BucketManifest::decode(&bytes).map_err(|_| BucketError::Remote(RemoteError::Integrity))?;
        if manifest.tenant_hash != want_tenant || manifest.actor != actor {
            return Err(BucketError::Remote(RemoteError::Integrity));
        }
        Ok(Some(LoadedHead { version, manifest }))
    }

    /// Upload immutable state chunks and publish a new fenced `ATCP\x00\x02` manifest via CAS.
    pub async fn commit(
        &self,
        params: CommitParams<'_>,
        req: &Request<'_>,
    ) -> Result<CommitReceipt, BucketError> {
        req.check()?;
        let t_hash = tenant_digest(params.tenant)?;
        if params.epoch == 0 {
            return Err(BucketError::InactiveEpoch);
        }
        if params.operation_id == [0u8; 32] {
            return Err(BucketError::InvalidRequest("zero operation_id is reserved"));
        }
        if params.state.len() > self.policy.max_state_bytes
            || params.dedupe_outbox.len() > MAX_DEDUPE_OUTBOX_BYTES
        {
            return Err(BucketError::BudgetExceeded);
        }
        let (target_generation, expected_version) = match &params.expected {
            ExpectedHead::Absent => (1u64, None),
            ExpectedHead::Present {
                version,
                epoch: prev_epoch,
                generation: prev_gen,
            } => {
                if *prev_gen == 0 {
                    return Err(BucketError::InvalidRequest("zero prior generation"));
                }
                if params.epoch < *prev_epoch {
                    return Err(BucketError::EpochRegression {
                        presented: params.epoch,
                        minimum: *prev_epoch,
                    });
                }
                let next_gen = prev_gen
                    .checked_add(1)
                    .ok_or(BucketError::InvalidRequest("generation overflow"))?;
                (next_gen, Some(version))
            }
        };

        let chunk_store = TenantChunks::new(&self.transport, params.tenant)?;
        let mut chunks = Vec::new();
        let mut uploaded = BTreeSet::new();
        for slice in params.state.chunks(self.policy.chunk_bytes) {
            let hash = sha256_bytes(slice);
            if uploaded.insert(hash) {
                let id =
                    put_retry(&chunk_store, slice, req, self.policy.chunk_put_attempts).await?;
                if hex_decode_32(&id)? != hash {
                    return Err(BucketError::Remote(RemoteError::Integrity));
                }
            }
            chunks.push(hash);
        }

        let state_checksum = sha256_bytes(params.state);
        let manifest = BucketManifest {
            tenant_hash: t_hash,
            actor: params.actor,
            schema: params.schema,
            code: params.code,
            operation_id: params.operation_id,
            epoch: params.epoch,
            generation: target_generation,
            mailbox_cursor: params.mailbox_cursor,
            total_bytes: params.state.len() as u64,
            state_checksum,
            dedupe_outbox: params.dedupe_outbox.to_vec(),
            chunks,
        };
        let encoded = manifest
            .encode()
            .map_err(|_| BucketError::InvalidRequest("manifest invariants failed"))?;
        let key = head_key(params.tenant, params.actor)?;
        let version = publish(&self.transport, &key, expected_version, &encoded, req).await?;

        Ok(CommitReceipt {
            version,
            epoch: manifest.epoch,
            generation: manifest.generation,
            operation_id: manifest.operation_id,
            chunk_count: manifest.chunks.len(),
            state_bytes: manifest.total_bytes,
            state_checksum,
        })
    }

    /// Reconcile an earlier `UnknownCommit` outcome by operation identity, epoch, and generation.
    pub async fn reconcile(
        &self,
        tenant: &str,
        actor: [u8; 16],
        attempted_epoch: u64,
        attempted_generation: u64,
        operation_id: [u8; 32],
        req: &Request<'_>,
    ) -> Result<ReconcileOutcome, BucketError> {
        if attempted_epoch == 0 || attempted_generation == 0 || operation_id == [0u8; 32] {
            return Err(BucketError::InvalidRequest("invalid reconciliation target"));
        }
        let Some(head) = self.load_head(tenant, actor, req).await? else {
            return Ok(ReconcileOutcome::NotCommittedAbsent);
        };
        if head.manifest.operation_id == operation_id {
            if head.manifest.epoch != attempted_epoch
                || head.manifest.generation != attempted_generation
            {
                return Err(BucketError::Remote(RemoteError::Integrity));
            }
            return Ok(ReconcileOutcome::Committed(CommitReceipt {
                version: head.version,
                epoch: head.manifest.epoch,
                generation: head.manifest.generation,
                operation_id,
                chunk_count: head.manifest.chunks.len(),
                state_bytes: head.manifest.total_bytes,
                state_checksum: head.manifest.state_checksum,
            }));
        }
        if head.manifest.generation < attempted_generation
            && head.manifest.epoch <= attempted_epoch
        {
            Ok(ReconcileOutcome::NotCommittedPrior(head))
        } else {
            Ok(ReconcileOutcome::SupersededOrAmbiguous(head))
        }
    }

    async fn download_and_verify_chunks(
        &self,
        tenant: &str,
        manifest: &BucketManifest,
        req: &Request<'_>,
    ) -> Result<Vec<u8>, BucketError> {
        let total = usize::try_from(manifest.total_bytes).map_err(|_| BucketError::BudgetExceeded)?;
        if total > self.policy.max_state_bytes {
            return Err(BucketError::BudgetExceeded);
        }
        let chunk_store = TenantChunks::new(&self.transport, tenant)?;
        let mut out = Vec::with_capacity(total);
        for (index, digest_bytes) in manifest.chunks.iter().enumerate() {
            let remaining = total
                .checked_sub(out.len())
                .ok_or(BucketError::Remote(RemoteError::Integrity))?;
            if remaining == 0 {
                return Err(BucketError::Remote(RemoteError::Integrity));
            }
            let hex = hex_encode(digest_bytes);
            let bytes = match chunk_store.get(&hex, remaining, sub_req(req)).await {
                Ok(b) => b,
                Err(RemoteError::NotFound) => {
                    return Err(BucketError::MissingChunk {
                        index,
                        digest: *digest_bytes,
                    });
                }
                Err(e) => return Err(BucketError::Remote(e)),
            };
            if bytes.is_empty() {
                return Err(BucketError::Remote(RemoteError::Integrity));
            }
            out.extend_from_slice(&bytes);
        }
        if out.len() != total || sha256_bytes(&out) != manifest.state_checksum {
            return Err(BucketError::Remote(RemoteError::Integrity));
        }
        Ok(out)
    }

    fn verify_guard<F>(
        &self,
        manifest: &BucketManifest,
        guard: &RestoreGuard,
        authorize: F,
    ) -> Result<(), BucketError>
    where
        F: FnOnce(&BucketManifest) -> Result<(), String>,
    {
        if manifest.epoch == 0 && !guard.allow_inactive_seed {
            return Err(BucketError::InactiveEpoch);
        }
        if manifest.epoch < guard.min_epoch {
            return Err(BucketError::EpochRegression {
                presented: manifest.epoch,
                minimum: guard.min_epoch,
            });
        }
        if manifest.schema != guard.expected_schema {
            return Err(BucketError::SchemaMismatch {
                expected: guard.expected_schema,
                actual: manifest.schema,
            });
        }
        if let Some(code) = guard.expected_code {
            if manifest.code != code {
                return Err(BucketError::CodeMismatch {
                    expected: code,
                    actual: manifest.code,
                });
            }
        }
        let total = usize::try_from(manifest.total_bytes).map_err(|_| BucketError::BudgetExceeded)?;
        if total > self.policy.max_state_bytes {
            return Err(BucketError::BudgetExceeded);
        }
        authorize(manifest).map_err(BucketError::Unauthorized)
    }

    /// Read-only verified restore: checks tenant binding, schema/code, epoch, authorization,
    /// byte bounds, every chunk's SHA-256, and full-state SHA-256 before returning bytes.
    pub async fn restore<F>(
        &self,
        tenant: &str,
        actor: [u8; 16],
        guard: RestoreGuard,
        authorize: F,
        req: &Request<'_>,
    ) -> Result<Option<RestoredActor>, BucketError>
    where
        F: FnOnce(&BucketManifest) -> Result<(), String>,
    {
        req.check()?;
        let Some(LoadedHead { version, manifest }) = self.load_head(tenant, actor, req).await?
        else {
            return Ok(None);
        };
        self.verify_guard(&manifest, &guard, authorize)?;
        let state = self
            .download_and_verify_chunks(tenant, &manifest, req)
            .await?;
        Ok(Some(RestoredActor {
            version,
            manifest,
            state,
        }))
    }

    /// Fenced activation & restore for actor revival or cross-node migration:
    /// requires `new_epoch > head.manifest.epoch`, validates schema/code/authorization and
    /// every referenced chunk, then atomically advances the manifest head to `new_epoch`
    /// (`generation + 1`) via CAS so any stale previous writer's ETag is immediately fenced
    /// at the bucket boundary before guest execution begins.
    pub async fn activate_and_restore<F>(
        &self,
        tenant: &str,
        actor: [u8; 16],
        new_epoch: u64,
        operation_id: [u8; 32],
        mut guard: RestoreGuard,
        authorize: F,
        req: &Request<'_>,
    ) -> Result<Option<RestoredActor>, BucketError>
    where
        F: FnOnce(&BucketManifest) -> Result<(), String>,
    {
        req.check()?;
        if new_epoch == 0 {
            return Err(BucketError::InactiveEpoch);
        }
        if operation_id == [0u8; 32] {
            return Err(BucketError::InvalidRequest("zero operation_id is reserved"));
        }
        let Some(LoadedHead { version, manifest }) = self.load_head(tenant, actor, req).await?
        else {
            return Ok(None);
        };
        if new_epoch <= manifest.epoch {
            return Err(BucketError::EpochRegression {
                presented: new_epoch,
                minimum: manifest.epoch.saturating_add(1),
            });
        }
        // Inactive fork seeds (`epoch == 0`) are activated here into `new_epoch >= 1`.
        guard.allow_inactive_seed = true;
        self.verify_guard(&manifest, &guard, authorize)?;
        let state = self
            .download_and_verify_chunks(tenant, &manifest, req)
            .await?;

        let mut fenced = manifest;
        fenced.epoch = new_epoch;
        fenced.generation = fenced
            .generation
            .checked_add(1)
            .ok_or(BucketError::InvalidRequest("generation overflow"))?;
        fenced.operation_id = operation_id;
        let encoded = fenced
            .encode()
            .map_err(|_| BucketError::InvalidRequest("fenced manifest invariants failed"))?;
        let key = head_key(tenant, actor)?;
        let new_version = publish(&self.transport, &key, Some(&version), &encoded, req).await?;
        Ok(Some(RestoredActor {
            version: new_version,
            manifest: fenced,
            state,
        }))
    }

    /// Typed `ATST\x00\x01` field-map checkpoint helper.
    pub async fn commit_record(
        &self,
        tenant: &str,
        actor: [u8; 16],
        epoch: u64,
        expected: ExpectedHead,
        operation_id: [u8; 32],
        schema: [u8; 32],
        code: [u8; 32],
        mailbox_cursor: u64,
        dedupe_outbox: &[u8],
        fields: &BTreeMap<u32, Vec<u8>>,
        req: &Request<'_>,
    ) -> Result<CommitReceipt, BucketError> {
        let encoded = state::encode(fields).map_err(BucketError::StateCodec)?;
        self.commit(
            CommitParams {
                tenant,
                actor,
                epoch,
                expected,
                operation_id,
                schema,
                code,
                mailbox_cursor,
                dedupe_outbox,
                state: &encoded,
            },
            req,
        )
        .await
    }

    /// Typed `ATST\x00\x01` field-map restore helper.
    pub async fn restore_record<F>(
        &self,
        tenant: &str,
        actor: [u8; 16],
        guard: RestoreGuard,
        authorize: F,
        req: &Request<'_>,
    ) -> Result<Option<(LoadedHead, BTreeMap<u32, Vec<u8>>)>, BucketError>
    where
        F: FnOnce(&BucketManifest) -> Result<(), String>,
    {
        let Some(restored) = self.restore(tenant, actor, guard, authorize, req).await? else {
            return Ok(None);
        };
        let fields = state::decode(&restored.state).map_err(BucketError::StateCodec)?;
        Ok(Some((
            LoadedHead {
                version: restored.version,
                manifest: restored.manifest,
            },
            fields,
        )))
    }

    /// Authorized state-only copy-on-write fork into an unallocated `child` actor within
    /// the same tenant chunk namespace (`F01`–`F08` in `fork-reclamation-v1.json`).
    pub async fn fork_data_only<F>(
        &self,
        tenant: &str,
        source: [u8; 16],
        expected_source_version: &Version,
        source_epoch: u64,
        source_generation: u64,
        child: [u8; 16],
        authorize: F,
        req: &Request<'_>,
    ) -> Result<LoadedHead, BucketError>
    where
        F: FnOnce(&BucketManifest) -> Result<(), String>,
    {
        req.check()?;
        let t_hash = tenant_digest(tenant)?;
        if source == child || source_epoch == 0 || source_generation == 0 {
            return Err(BucketError::InvalidRequest("invalid fork identities or source version"));
        }
        let Some(src_head) = self.load_head(tenant, source, req).await? else {
            return Err(BucketError::SourceStale);
        };
        if &src_head.version != expected_source_version
            || src_head.manifest.epoch != source_epoch
            || src_head.manifest.generation != source_generation
        {
            return Err(BucketError::SourceStale);
        }
        authorize(&src_head.manifest).map_err(BucketError::Unauthorized)?;

        // Verify every referenced immutable chunk exists and passes SHA-256 integrity (`F07`).
        let _ = self
            .download_and_verify_chunks(tenant, &src_head.manifest, req)
            .await?;

        // Re-verify source authority has not moved while chunks were validated (`F04`).
        let Some(rechecked) = self.load_head(tenant, source, req).await? else {
            return Err(BucketError::SourceStale);
        };
        if &rechecked.version != expected_source_version
            || rechecked.manifest.epoch != source_epoch
            || rechecked.manifest.generation != source_generation
        {
            return Err(BucketError::SourceStale);
        }

        let seed = BucketManifest {
            tenant_hash: t_hash,
            actor: child,
            schema: src_head.manifest.schema,
            code: src_head.manifest.code,
            operation_id: [0u8; 32],
            epoch: 0,
            generation: 1,
            mailbox_cursor: 0,
            total_bytes: src_head.manifest.total_bytes,
            state_checksum: src_head.manifest.state_checksum,
            dedupe_outbox: Vec::new(),
            chunks: src_head.manifest.chunks,
        };
        let encoded = seed
            .encode()
            .map_err(|_| BucketError::InvalidRequest("fork seed invariants failed"))?;
        let child_key = head_key(tenant, child)?;
        let version = match publish(&self.transport, &child_key, None, &encoded, req).await {
            Ok(v) => v,
            Err(RemoteError::Conflict) => return Err(BucketError::ChildOccupied),
            Err(e) => return Err(BucketError::Remote(e)),
        };
        Ok(LoadedHead {
            version,
            manifest: seed,
        })
    }

    /// Collect all committed chunk roots across `actors` in `tenant`, including inactive
    /// fork seeds (`R01`). Corrupt manifests fail the inventory closed.
    pub async fn inventory_roots(
        &self,
        tenant: &str,
        actors: &[[u8; 16]],
        req: &Request<'_>,
    ) -> Result<BTreeSet<[u8; 32]>, BucketError> {
        req.check()?;
        validate_tenant(tenant)?;
        let mut roots = BTreeSet::new();
        for actor in actors {
            if let Some(head) = self.load_head(tenant, *actor, req).await? {
                roots.extend(head.manifest.chunks);
            }
        }
        Ok(roots)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_v2_roundtrip_and_tamper_rejection() {
        let m = BucketManifest {
            tenant_hash: tenant_digest("tenant-a").unwrap(),
            actor: [7u8; 16],
            schema: [2u8; 32],
            code: [3u8; 32],
            operation_id: [9u8; 32],
            epoch: 4,
            generation: 2,
            mailbox_cursor: 11,
            total_bytes: 5,
            state_checksum: sha256_bytes(b"hello"),
            dedupe_outbox: b"outbox-1".to_vec(),
            chunks: vec![sha256_bytes(b"hello")],
        };
        let bytes = m.encode().unwrap();
        assert_eq!(BucketManifest::decode(&bytes).unwrap(), m);

        for cut in 0..bytes.len() {
            assert!(BucketManifest::decode(&bytes[..cut]).is_err());
        }
        for pos in [0, 7, 50, 140, bytes.len() - 1] {
            let mut flipped = bytes.clone();
            flipped[pos] ^= 0x01;
            assert!(BucketManifest::decode(&flipped).is_err());
        }

        // Active epoch with zero operation_id must fail.
        let mut bad = m.clone();
        bad.operation_id = [0u8; 32];
        assert!(bad.encode().is_err());

        // Inactive seed (`epoch = 0`) with non-empty outbox or cursor > 0 must fail.
        let mut bad_seed = m;
        bad_seed.epoch = 0;
        bad_seed.generation = 1;
        bad_seed.operation_id = [0u8; 32];
        bad_seed.mailbox_cursor = 1;
        assert!(bad_seed.encode().is_err());
    }

    #[test]
    fn namespace_validation_rejects_traversal_and_uppercase() {
        for bad in ["", ".", "..", "TenantA", "a/b", "a b", "../x"] {
            assert_eq!(validate_tenant(bad), Err(BucketError::InvalidNamespace));
        }
        assert!(validate_tenant("tenant-01.prod_a").is_ok());
    }
}
