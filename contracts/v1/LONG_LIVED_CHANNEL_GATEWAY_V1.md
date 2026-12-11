# Long-lived channel gateway contract v1

**Status: PROPOSED / NOT RATIFIED.** This shared contract defines provider-neutral connection/session ownership and queue-to-worker dispatch semantics. The language architecture is proposed in [atto-spec long-lived channel gateway v1](https://github.com/atto-lang/atto-spec/pull/586). This contract composes with the existing [TCP shared-pool capabilities v1](TCP_SHARED_POOL_CAPABILITIES_V1.md), [durable mailbox contract](ACTOR_ACTIVATION_DURABLE_MAILBOX_V1.md), [actor pub/sub v1](https://github.com/atto-lang/atto-spec/blob/main/language/actor-pubsub-v1.md), and Async TCP chapter 26. It must not redefine socket pooling, actor identity, durable activation, or topic semantics.

## 1. Logical components and ownership

| Component | Cardinality | Owns | Must not own |
|---|---|---|---|
| ListenerService | per deployed listener/shard | bind/accept, TLS termination policy, admission and drain | guest actor state, worker invocation lifetime |
| ConnectionSession | one per physical client connection | affine socket or reader/writer halves, framing, heartbeat, one ordered writer, request correlation | broker consumer credentials, another session's socket |
| ChannelActor | per tenant/channel/partition (deployment-chosen) | topic/subscription policy, queue subscription, routing, bounded fanout/dispatch | raw client sockets, TLS private keys, unbounded session buffers |
| WorkerInvocation | per request or bounded batch | application computation and effect receipt | client socket and long-lived session |
| SessionRegistry | sharded control-plane service | opaque session ID, owner placement, connection epoch, bounded resume metadata | authority inferred from client-provided IDs |

A ChannelActor can serve many ConnectionSessions. One ChannelActor per queue/channel is a valid policy, not a required physical connection mapping. Partition only when order, throughput or tenant isolation requires it. Each raw socket has exactly one physical transport owner and one serialized output path.

## 2. Two acknowledgements, not one

The gateway MUST distinguish the following stages:

1. **Socket receipt:** bytes reached the listener/session.
2. **Authenticated request:** framing and principal/channel authorization succeeded.
3. **Durable work admission:** the request and its dispatch intent are durably accepted.
4. **Worker claim/start:** a provider or worker claimed the work.
5. **Worker effect receipt:** the idempotent application effect committed or entered an explicit uncertain state.
6. **Reply publication:** a result was durably written to the reply route/store.
7. **Client transport write:** the session's writer handed bytes to the transport.
8. **Client application acknowledgement:** only present if the application protocol explicitly defines one.

A success at one stage MUST NOT be reported as success at a later stage. In particular, a successful socket write is not proof the client processed the message; a queue ACK is not proof the worker effect completed.

## 3. Canonical envelope

The following logical fields are required where applicable. Concrete binary/JSON encoding is provider/profile-specific and must be versioned.

| Field | Rule |
|---|---|
| version, kind | bounded protocol version and request/result/control kind |
| tenant_scope, principal_scope | minted from verified auth by trusted ingress; untrusted client fields cannot grant authority |
| channel_id, partition_key | canonical allowlisted route; not an arbitrary queue URL/name |
| session_id, connection_epoch | opaque session identity plus monotonically increasing, non-reusable generation |
| request_id, correlation_id | unique bounded IDs; response must match request and connection epoch |
| idempotency_key | stable across retries of one logical effect |
| sequence | scoped sequence for per-session/channel ordering and resume |
| deadline, cancel_epoch | bounded deadline and revocable cancellation generation |
| payload_length, payload | validated length before allocation, immutable payload ownership |
| reply_route | supervisor-issued opaque route/capability, not arbitrary client-selected URL |

Never serialize sockets, file descriptors, TLS keys, pointers, raw actor references, host callback objects or unforgeable in-process lease objects.

## 4. Queue-to-worker bridge

- The ChannelActor or trusted adapter accepts a request only after the downstream durable system confirms admission.
- The adapter stores the idempotency/correlation identity alongside the queue message.
- A provider-managed event source or push subscription invokes the worker when work becomes available. If using pull, the poller must be a live process; a suspended actor cannot poll.
- Worker retries may duplicate execution. The worker must use an idempotency key and durable effect receipt/outbox, or report uncertain outcome for reconciliation.
- The worker publishes results to a durable reply route. The gateway validates session existence, tenant scope, request ID and current connection epoch before forwarding.
- If no session is live, result policy must be explicit: retain for reconnect/resume, persist for retrieval, expire with a result receipt, or route to a dead-letter/reconciliation path.
- Do not synchronously await an ephemeral worker while holding a session read/write operation or scarce listener credit.

## 4A. Queue activation and pull ownership modes

A deployment selects one activation mode per subscription/consumer group unless explicit competing-consumer or fanout behavior is part of the design.

1. **Provider-managed activation:** SQS event source mapping invokes Lambda, or Pub/Sub push invokes Cloud Run. Atto publishes durable requests and consumes correlated results. No Atto queue poller must remain alive.
2. **Atto-resident pull dispatcher:** one configured ChannelActor/dispatcher per queue, channel or partition remains running, pulls a bounded batch, forwards it to an asynchronous worker endpoint, and settles the source delivery only after durable next-hop acceptance. This actor is a shared channel consumer, not one actor per message or client socket.

The resident puller is an independently budgeted service. Its minimum replica count must be at least one while pull consumption is promised. A suspended process does not poll. It must stop pulling when downstream credits are exhausted, extend source visibility/ack leases only while bounded work is in flight, and settle/release on a known outcome. A late/uncertain handoff uses an idempotency receipt and reconciliation; it must not be acknowledged as successful merely because an HTTP connection was opened.

AWS SQS pull mode: the Atto dispatcher receives with a bounded wait/batch, asynchronously invokes the approved Lambda or worker target, and deletes only after the invocation handoff is durably accepted. A Lambda async acceptance receipt is not a worker-effect receipt.

GCP Pub/Sub pull mode: the Atto dispatcher pulls a bounded batch, calls the configured authenticated Cloud Run worker endpoint, and ACKs only after the worker or downstream durable inbox has accepted the request. Extend ack deadlines within a bounded policy; NACK/allow expiry on known transient failure. The result path remains separate.

Do not run provider-managed activation and an Atto puller against the same subscription unless the deployment deliberately declares competing consumers. Raw listener minimum replicas and queue-dispatcher minimum replicas are independent: a managed WebSocket provider edge may need zero Atto raw-listener replicas while an Atto queue pull dispatcher still needs one live replica.

## 5. Session and channel leases

### Session identity

`SessionIdentity = (session_id, owner_shard, connection_epoch, tenant_scope, expiry)`

A successful reconnect receives a new connection epoch even when it resumes the same logical session. Old workers/results must not write to the new physical socket using the old epoch. The resume token is a separate unguessable, revocable, short-lived capability, bound to audience, tenant, expiry and permitted cursor range.

### Channel subscription

Channel identity is `(broker_instance, tenant_scope, channel_name, payload_type, partition_policy)`. Subscription is independently revocable. Group membership is not supervision or socket ownership. A ChannelActor may keep a broker-side TCP connection, but that connection is subject to the existing trusted pool rules: tenant/principal/TLS/SNI/ALPN partitioning, explicit codec, single ordered writer, safe retirement and no generic raw-stream multiplexing.

## 6. Backpressure, credits and ordering

Every buffer and queue has an explicit maximum: connections, sessions, in-flight requests, per-session queued frames/bytes, per-channel work credits, broker pull batch, worker concurrency, reply backlog, maximum frame/message size and per-tenant totals.

Recommended credit flow:

1. Session receives a bounded ingress credit.
2. ChannelActor reserves a bounded queue/admission credit before forwarding.
3. Worker dispatch is bounded by provider and tenant concurrency.
4. Reply path reserves session/channel output credit before reading or accepting more results.
5. Session writer returns credit only after its transport operation completes; application ACK is a separate optional protocol step.

When credits are exhausted:
- pull consumers stop pulling or reduce batch size;
- push consumers must not acknowledge until the next durable hop accepts the message;
- a durable queue/store may absorb bounded backlog where policy allows;
- otherwise reject/throttle the request or disconnect a slow consumer explicitly.

No actor heap may grow with unbounded outstanding worker results. TCP receive-window pressure alone is insufficient as an application-level quota.

Ordering must be declared as one of: per-connection request order, per-channel partition order, per-key order, or unordered. Never assume a total order across independent channels or workers.

## 7. Failure and recovery matrix

| Failure | Required behavior |
|---|---|
| Listener process exits | physical sessions close; clients reconnect; registry invalidates old owner epoch |
| ChannelActor restarts | queue subscription is recreated; durable offsets/leases/replay policy are provider-specific |
| Worker times out with unknown effect outcome | do not blindly replay a non-idempotent effect; reconcile by idempotency key |
| Reply is published but client disconnects | retain/persist/expire under declared resume policy; do not route through stale epoch |
| Slow client | stop credits, bound output, spill only to durable storage or close by policy |
| Duplicate queue delivery | idempotency key prevents duplicate effect or returns prior receipt |
| Queue/provider outage | reject or bound pending requests, expose degraded status; no infinite in-memory queue |
| Deployment drain | stop accepts, drain/persist admitted work, close physical sockets, release leases only after I/O quiesces |
| Stale session/result | reject by owner shard + connection epoch + tenant scope |

## 8. Deployment profiles

### AWS

- Raw TCP: long-running Atto listener on ECS/Fargate or EKS behind NLB.
- Queue worker: SQS queue and Lambda event source mapping; ChannelActor writes requests, Lambda performs bounded work, and results return through a reply queue/topic.
- Managed WebSocket edge alternative: API Gateway WebSocket API. Treat its documented 2-hour connection lifetime, 10-minute idle timeout, 32 KiB frame and 128 KiB message quotas as protocol limits; support reconnect/resume.
- NLB TCP idle timeout is configurable 60–6000 seconds (default 350 seconds). Align target ENI TCP established timeout and client/target keepalive policy.

### Google Cloud

- Raw TCP: GKE or Compute Engine listener deployment behind an external TCP load balancer; retain serving capacity for active connections.
- Bounded WebSocket edge: Cloud Run supports WebSocket requests up to a configured request timeout (currently max 60 minutes); reconnect is mandatory and session affinity is best effort.
- Worker bridge: Pub/Sub topic and push subscription to Cloud Run/function HTTPS endpoint, or a resident Pub/Sub puller. Push returns success only after its durable next hop accepts; failed/expired requests can be redelivered.
- Cross-instance fanout requires external shared pub/sub or state; do not rely on an in-memory channel actor on another Cloud Run instance.

Provider limits are external service contracts, not portable Atto guarantees; deployment manifests must pin and revalidate them.

## 9. Qualification and evidence

See [long-lived channel gateway registry v1](https://github.com/atto-lang/atto-platform-conformance/pull/1561). Each backend/provider pair reports separately:
- listener accept/bind profile;
- TLS/auth boundary;
- active session ownership;
- ChannelActor routing and provider queue integration;
- worker start/result correlation;
- reconnect/resume and stale epoch rejection;
- bounded backpressure and graceful drain;
- actual provider limit/idle timeout behavior.

Statuses are `PASSED`, `FAILED`, `EXPECTED_REJECT`, `UNSUPPORTED`, `NOT_EXECUTED`. A host TCP pool test, source parser test, model, synthetic receipt or zero-step job cannot be promoted to compiled guest/provider evidence. Record exact source commit/tree, compiler binary digest, runtime/provider versions, test IDs, runner and raw stepful receipts.

## AttoCo deployment companions

- [Provider-matched control-plane intent v1 — atto-co/atto-cloud-control-plane.rs #10](https://github.com/atto-co/atto-cloud-control-plane.rs/pull/10).
- [Network ingress/drain boundaries — atto-co/atto-network.rs #5](https://github.com/atto-co/atto-network.rs/pull/5).
- [AWS/GCP deployment blueprints — atto-co/atto-infra #3](https://github.com/atto-co/atto-infra/pull/3).

The AttoCo documents describe optional deployment infrastructure and do not add hosted-service dependencies to the language/runtime contract.

## 10. Non-goals

No guarantee of unbounded socket lifetime, exactly-once side effects, transparent physical TCP migration, a universal WebSocket/TCP listener on every target, provider-independent retry order, or automatic conversion of a browser/worker WebSocket into a raw TCP socket. The contract standardizes semantics and evidence, not provider implementation.
