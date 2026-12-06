# Replication safety

Normative proposed security gates; not implementation evidence.

Use intersecting quorums with joint consensus for membership changes; persist term and vote before response; require log freshness for election. A witness without data cannot replace a durable data quorum. Fence all writes atomically at sinks using monotonic epoch and actor incarnation; reject overflow.

Acceptance: executable positive and negative controls, exact-head CI, no unsupported capability reported as pass.
