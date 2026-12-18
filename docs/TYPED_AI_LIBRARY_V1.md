# Portable typed AI library — draft

Depends on the typed AI inference proposal in atto-spec. Candidate modules and API names only; no new grammar or implementation.

| Module | Responsibility |
|---|---|
| std.ai | InferenceClient, request/response, typed errors |
| std.ai.schema | Build-time descriptors, version identity |
| std.ai.decode | Strict and bounded recovering decoding |
| std.ai.stream | Partial values, revision and terminal events |
| std.ai.tools | Capability-checked dispatch |
| std.ai.policy | Deadline, retry, fallback and token/byte budgets |
| std.ai.test | Fake providers and deterministic replay |
| std.ai.trace | Redacted provenance and timing |

Use snake_case functions and UpperCamelCase types; candidate operations include infer, infer_stream, decode_strict, decode_recovering, from_replay. Integrate existing suspends, Futures, Channels, Streams and Rx contracts through typed adapters; no second scheduler. Provider capability negotiation must fail closed when a requested guarantee is unavailable. Distinguish local model inference from network clients.

Bound nesting, bytes, token count, repairs, queue depth, attempts and allocation. Cancellation propagates to provider and decoder; late responses cannot revive cancelled requests. Retry shares original deadline and budget. Do not replay committed external effects; use idempotency keys and explicit uncertain-outcome reconciliation. Trace raw prompts only by explicit policy, never credentials by default.

Portable code belongs in stdlib/ after spec approval; target-specific transport adapters belong in backend repos. Use finite AOT descriptors and deterministic reclamation; no GC fallback. Require exact guest evidence in single and multi-thread profiles. Status: design only, NOT_EXECUTED.