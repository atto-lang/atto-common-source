# Sparse authorization invalidation v1 (proposal)
Production std implementations belong to each backend. This contract is not implementation evidence.

## API semantics
std.collections.bitmap: checked dense indices, fixed capacity, explicit allocation failure.
std.collections.epoch_map: bounded exact map keyed by canonical issuer, tenant, scope kind and subject; monotonic u64 versions, no wrap or identifier reuse.
std.theatre.invalidation: authenticated ordered stream, atomic snapshot plus cursor, durable transactional outbox, gap detection and replay.
std.auth.invalidation: returns INVALID, CHECK_AUTHORITY, or CLAIMS_ELIGIBLE; never returns an authorization grant. Caller still checks requested permission and token scope.

## Fast path
Validate signature, pinned algorithm, issuer, audience, expiration, not-before, maximum token lifetime and canonical identity first. Require signed versions from the same authority snapshot as claims. For each user, session, tenant and policy scope, compare token version to retained minimum. A lower version requires authoritative validation. An absent entry is usable only with a complete snapshot and contiguous authenticated stream plus an unexpired authority freshness bound. Strong mode always checks authoritative state or an equivalent linearizable barrier. Bounded mode permits a documented revocation window; a heartbeat must certify a committed stream watermark, not merely connectivity. Never renew freshness on replay or local receipt time alone.

## Retention and resource limits
Retain invalidations until every affected token is guaranteed expired, including issuance races and accepted clock skew. Token issuance must be serialized with version changes or use a consistent snapshot with a bounded issuance delay. If this cannot be established, retain entries or disable fast path. Refreshing a token never clears invalidation state. On capacity exhaustion, gaps, restart, clock uncertainty, counter exhaustion or conflicting duplicates, disable fast path before dropping state; recover only via verified snapshot and replay. No LRU eviction of live invalidations. Optional Bloom/rotating filters are conservative prefilters only; saturation, rotation and insertion failures cannot create eligible stale claims. No per-user actor or session allocation is required.

## Verification gates
Negative cases: stale user/session/tenant/global versions, wrong issuer, cross-tenant collision, invalid signature, expired token, duplicate conflicting event, missing sequence, stale heartbeat, restart, capacity exhaustion, version wrap, early eviction, concurrent issuance and revocation, refresh on one device while another retains old token.
Prove no false eligibility relative to certified watermark, bounded freshness under explicit clock assumptions, monotonicity, and fail-closed recovery. Strong operations require commit-time fencing where authorization and side effect can race.
Measure guest allocation count, bytes per retained key, lookup latency and database fallback rates for 10M/100M/1B identity populations with varied change rates. All backend guest evidence initially NOT_EXECUTED.
Reference: RFC 7662 section 4 (https://www.rfc-editor.org/rfc/rfc7662.html#section-4).
