//! Bounded full-jitter immutable upload retries on Tokio. Never use for mutable manifests.
use crate::{digest, remote::{RemoteChunks, RemoteError, Request}, s3_sdk::guard};
use std::time::Duration;

pub struct Backoff {
    pub attempts: u8,
    pub base_ms: u64,
    pub cap_ms: u64,
    /// Caller supplies a non-shared random seed in production; tests use fixed seeds.
    pub seed: u64,
}
impl Backoff {
    fn validate(&self) -> Result<(), RemoteError> {
        if self.attempts == 0 || self.attempts > 32 || self.base_ms == 0 ||
            self.base_ms > self.cap_ms || self.cap_ms > 60_000 {
            return Err(RemoteError::Integrity);
        }
        Ok(())
    }
    pub fn delay(&self, retry: u8, state: &mut u64) -> Duration {
        let ceiling = self.base_ms.saturating_mul(1u64 << retry.min(31)).min(self.cap_ms);
        // xorshift for scheduling jitter only, never cryptography.
        if *state == 0 { *state = 0x9e3779b97f4a7c15; }
        *state ^= *state << 13; *state ^= *state >> 7; *state ^= *state << 17;
        Duration::from_millis(*state % (ceiling.saturating_add(1)))
    }
}

pub async fn put_with_backoff(store: &impl RemoteChunks, bytes: &[u8],
    req: &Request<'_>, policy: &Backoff) -> Result<String, RemoteError>
{
    policy.validate()?;
    let id = digest(bytes);
    let mut seed = policy.seed;
    let mut ambiguous = false;
    let request = || Request { deadline: req.deadline, cancelled: req.cancelled };
    let preserve = |e, ambiguous| if ambiguous { RemoteError::UnknownCommit } else { e };
    for attempt in 0..policy.attempts {
        req.check().map_err(|e| preserve(e, ambiguous))?;
        match store.put(bytes, request()).await {
            Ok(actual) if actual == id => return Ok(id),
            Ok(_) => return Err(RemoteError::Integrity),
            Err(RemoteError::UnknownCommit) => {
                ambiguous = true;
                match store.get(&id, bytes.len(), request()).await {
                    Ok(b) if b == bytes => return Ok(id),
                    Ok(_) | Err(RemoteError::Integrity) => return Err(RemoteError::Integrity),
                    Err(RemoteError::NotFound | RemoteError::Retryable | RemoteError::UnknownCommit) => {},
                    Err(e) => return Err(preserve(e, ambiguous)),
                }
            }
            Err(RemoteError::Retryable) => {},
            Err(RemoteError::Integrity) => return Err(RemoteError::Integrity),
            Err(e) => return Err(preserve(e, ambiguous)),
        }
        if attempt + 1 < policy.attempts {
            guard(req, tokio::time::sleep(policy.delay(attempt, &mut seed))).await
                .map_err(|e| preserve(e, ambiguous))?;
        }
    }
    Err(preserve(RemoteError::Retryable, ambiguous))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mock_remote::{Mock, Fault};
    use std::{sync::atomic::AtomicBool, time::Instant};
    #[test]
    fn jitter_stays_within_exponential_cap() {
        let p = Backoff { attempts: 8, base_ms: 10, cap_ms: 50, seed: 12 };
        let mut seed = p.seed;
        for i in 0..32 {
            assert!(p.delay(i, &mut seed).as_millis() <= (10u128 << i).min(50));
        }
    }
    #[tokio::test]
    async fn retries_and_reconciles_immutable_writes() {
        let m = Mock::default();
        m.inject(Fault::BeforeWrite);
        m.inject(Fault::LostAck);
        let c = AtomicBool::new(false);
        let req = Request { deadline: Instant::now()+Duration::from_secs(2), cancelled: &c };
        let p = Backoff { attempts: 2, base_ms: 1, cap_ms: 4, seed: 1 };
        assert_eq!(put_with_backoff(&m, b"state", &req, &p).await, Ok(digest(b"state")));
        assert_eq!(m.count(), 1);
    }
}
