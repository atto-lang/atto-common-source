# Durable actor boundary v1

Proposed shared conformance oracle. Run `node --test tests/durable-boundary-v1.test.mjs`. No compiler or guest execution is implied.

The compiler checks explicit suspension effects, critical regions, live exclusive borrows and persistable state. The scheduler suspends the invocation and releases its physical worker while awaiting host I/O. Concurrent actors remain concurrent. A consistent snapshot may use versioning. Only migration requires closing admissions here. Count other invocations separately from the requesting continuation.

The host supplies authenticated capability, supervisor and actor incarnation facts. The fixture uses safe integers. Reject unrepresentable counters without rounding. Eligible means permission to attempt an operation. Repeat guard checks atomically at publication. A stale completion cannot reopen admission. After an ambiguous transfer read the authority before deciding which supervisor can restart. On pre-transfer timeout reopen only if the original guard is still valid. Fork uses a distinct identity and never replays the source outbox.

This fixture covers ordinary serializable state. Native handles, provider credentials, SQLite, buckets, consensus, timers, cancellation machinery and storage policy belong in host adapters. The oracle is not an authorization service.
