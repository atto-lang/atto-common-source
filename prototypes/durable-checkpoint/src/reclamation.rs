//! Protected-root accounting for immutable checkpoint chunk reclamation.
//!
//! Enforces `R01`–`R03` from `durable-checkpoint/fork-reclamation-v1.json`:
//! committed-root inventory alone is never authority to delete chunks. A sweep
//! plan requires active restore pins, pending/ambiguous upload reservations,
//! and retained historical checkpoints to be excluded alongside committed roots.
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct PinToken(u64);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct UploadToken(u64);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReclamationError {
    UnknownPin,
    UnknownUpload,
    AmbiguousUploadUnresolved,
    InventoryOnlySweepDenied,
}

#[derive(Debug, Clone)]
struct UploadEntry {
    chunks: BTreeSet<[u8; 32]>,
    ambiguous: bool,
}

#[derive(Debug, Default)]
pub struct ProtectionRegistry {
    next_id: u64,
    restore_pins: BTreeMap<PinToken, BTreeSet<[u8; 32]>>,
    uploads: BTreeMap<UploadToken, UploadEntry>,
    historical: Vec<(u64, BTreeSet<[u8; 32]>)>,
    retention_horizon: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SweepPlan {
    pub protected: BTreeSet<[u8; 32]>,
    pub deletable: BTreeSet<[u8; 32]>,
}

/// Deleting based solely on a committed-root inventory (`R02`) is always denied.
pub fn delete_from_committed_inventory_only(
    _committed_roots: &BTreeSet<[u8; 32]>,
    _candidates: &BTreeSet<[u8; 32]>,
) -> Result<SweepPlan, ReclamationError> {
    Err(ReclamationError::InventoryOnlySweepDenied)
}

impl ProtectionRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn alloc_id(&mut self) -> u64 {
        self.next_id = self
            .next_id
            .checked_add(1)
            .expect("protection token counter overflow");
        self.next_id
    }

    /// Pin chunks before reading/restoring or verifying a fork source (`R03`).
    pub fn pin_restore(&mut self, chunks: impl IntoIterator<Item = [u8; 32]>) -> PinToken {
        let token = PinToken(self.alloc_id());
        self.restore_pins.insert(token, chunks.into_iter().collect());
        token
    }

    pub fn release_pin(&mut self, token: PinToken) -> Result<(), ReclamationError> {
        self.restore_pins
            .remove(&token)
            .map(|_| ())
            .ok_or(ReclamationError::UnknownPin)
    }

    /// Reserve chunks before uploading for an unpublished checkpoint (`R03`).
    pub fn reserve_upload(&mut self, chunks: impl IntoIterator<Item = [u8; 32]>) -> UploadToken {
        let token = UploadToken(self.alloc_id());
        self.uploads.insert(
            token,
            UploadEntry {
                chunks: chunks.into_iter().collect(),
                ambiguous: false,
            },
        );
        token
    }

    /// Mark an upload reservation ambiguous after timeout/cancellation/UnknownCommit.
    /// Ambiguous reservations cannot be released via ordinary abort; the caller must
    /// reconcile the remote head first and explicitly call [`Self::resolve_ambiguous_upload`].
    pub fn mark_ambiguous(&mut self, token: UploadToken) -> Result<(), ReclamationError> {
        let entry = self
            .uploads
            .get_mut(&token)
            .ok_or(ReclamationError::UnknownUpload)?;
        entry.ambiguous = true;
        Ok(())
    }

    pub fn release_upload(&mut self, token: UploadToken) -> Result<(), ReclamationError> {
        let entry = self
            .uploads
            .get(&token)
            .ok_or(ReclamationError::UnknownUpload)?;
        if entry.ambiguous {
            return Err(ReclamationError::AmbiguousUploadUnresolved);
        }
        self.uploads.remove(&token);
        Ok(())
    }

    pub fn resolve_ambiguous_upload(&mut self, token: UploadToken) -> Result<(), ReclamationError> {
        self.uploads
            .remove(&token)
            .map(|_| ())
            .ok_or(ReclamationError::UnknownUpload)
    }

    /// Retain replaced checkpoint chunks until `retention_horizon` advances past `until_tick`.
    pub fn retain_historical(
        &mut self,
        until_tick: u64,
        chunks: impl IntoIterator<Item = [u8; 32]>,
    ) {
        if until_tick > self.retention_horizon {
            self.historical
                .push((until_tick, chunks.into_iter().collect()));
        }
    }

    pub fn advance_retention_horizon(&mut self, now_tick: u64) {
        if now_tick > self.retention_horizon {
            self.retention_horizon = now_tick;
            self.historical.retain(|(until, _)| *until > now_tick);
        }
    }

    pub fn protected_roots(&self, committed_roots: &BTreeSet<[u8; 32]>) -> BTreeSet<[u8; 32]> {
        let mut protected = committed_roots.clone();
        for pinned in self.restore_pins.values() {
            protected.extend(pinned.iter().copied());
        }
        for upload in self.uploads.values() {
            protected.extend(upload.chunks.iter().copied());
        }
        for (until, chunks) in &self.historical {
            if *until > self.retention_horizon {
                protected.extend(chunks.iter().copied());
            }
        }
        protected
    }

    pub fn plan_sweep(
        &self,
        committed_roots: &BTreeSet<[u8; 32]>,
        stored_candidates: &BTreeSet<[u8; 32]>,
    ) -> SweepPlan {
        let protected = self.protected_roots(committed_roots);
        let deletable = stored_candidates
            .difference(&protected)
            .copied()
            .collect();
        SweepPlan {
            protected,
            deletable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protects_pins_ambiguous_uploads_and_history() {
        let a = [1u8; 32];
        let b = [2u8; 32];
        let c = [3u8; 32];
        let d = [4u8; 32];
        let orphan = [9u8; 32];
        let committed = BTreeSet::from([a]);
        let candidates = BTreeSet::from([a, b, c, d, orphan]);

        assert_eq!(
            delete_from_committed_inventory_only(&committed, &candidates),
            Err(ReclamationError::InventoryOnlySweepDenied)
        );

        let mut reg = ProtectionRegistry::new();
        let pin = reg.pin_restore([b]);
        let up = reg.reserve_upload([c]);
        reg.retain_historical(10, [d]);

        let plan = reg.plan_sweep(&committed, &candidates);
        assert_eq!(plan.deletable, BTreeSet::from([orphan]));

        reg.mark_ambiguous(up).unwrap();
        assert_eq!(
            reg.release_upload(up),
            Err(ReclamationError::AmbiguousUploadUnresolved)
        );
        // Still protected while ambiguous!
        assert!(!reg.plan_sweep(&committed, &candidates).deletable.contains(&c));

        reg.resolve_ambiguous_upload(up).unwrap();
        reg.release_pin(pin).unwrap();
        reg.advance_retention_horizon(10);
        let final_plan = reg.plan_sweep(&committed, &candidates);
        assert_eq!(final_plan.deletable, BTreeSet::from([b, c, d, orphan]));
    }
}
