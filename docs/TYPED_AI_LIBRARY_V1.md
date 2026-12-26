# Portable typed AI library — draft

Depends on the typed AI inference proposal in atto-spec. Candidate modules and API names only; no new grammar or implementation.

| Module | Responsibility |
|---|---|
| std.ai | InferenceClient, request/response, typed errors |
| std.ai.schema | Build-time descriptors, version identity |
| std.ai.prompt | Typed prompt templates, slot binding, secret handling |
| std.ai.provider | Provider capability negotiation, local/remote adapters |
| std.ai.decode | Strict and bounded recovering decoding |
| std.ai.stream | Partial values, revision and terminal events |
| std.ai.tools | Capability-checked dispatch |
| std.ai.policy | Deadline, retry, fallback and token/byte budgets |
| std.ai.test | Fake providers and deterministic replay |
| std.ai.trace | Redacted provenance and timing |

Namespace reconciliation (2026-12-21): `std.ai.prompt` and `std.ai.provider` are added above to match the atto-spec review proposal. There is no separate `std.ai.validation` module in v1 — validation is the `validate` operation producing `Validated<T,P>` — and no `std.ai.eval` module until deterministic fake-provider replay is qualified; evaluation belongs in `std.ai.test` for now. Do not invent parallel namespaces in backend repos.

Use snake_case functions and UpperCamelCase types; candidate operations include infer, infer_stream, decode_strict, decode_recovering, from_replay. Integrate existing suspends, Futures, Channels, Streams and Rx contracts through typed adapters; no second scheduler. Provider capability negotiation must fail closed when a requested guarantee is unavailable. Distinguish local model inference from network clients.

Bound nesting, bytes, token count, repairs, queue depth, attempts and allocation. Cancellation propagates to provider and decoder; late responses cannot revive cancelled requests. Retry shares original deadline and budget. Do not replay committed external effects; use idempotency keys and explicit uncertain-outcome reconciliation. Trace raw prompts only by explicit policy, never credentials by default.

Portable code belongs in stdlib/ after spec approval; target-specific transport adapters belong in backend repos. Use finite AOT descriptors and deterministic reclamation; no GC fallback. Require exact guest evidence in single and multi-thread profiles. Status: design only, NOT_EXECUTED.

## V2 shared contracts (WP2–10)

Candidate names only; keep portable implementations under stdlib/ after canonical APIs stabilize. JS host adapter is a deliberately narrow consumer of compiler schema metadata.

| Type / operation | Contract |
|---|---|
| Prompt / render | finite named slots, typed input, no secret interpolation by default |
| Schema / build_plan | static IR with stable identities, canonical digest; unsupported fields rejected |
| Predicted / validate | opaque complete value; matching predicate binds exact immutable value |
| Validated<T,P> | predicate-checked value; construction restricted to the predicate evaluator, evidence bound to exact value, predicate and schema version |
| Verified / Proven | restricted constructors, independent evidence/checker, no inferred fact |
| Partial / infer_stream | attempt and revision, owned immutable provisional snapshot |
| InferenceClient / infer | provider capability negotiation; explicit suspension and errors |
| Tool / invoke | validated schema, live scoped grant, bounded idempotency ledger |
| InferenceBudget / reserve | checked counters, shared parent budget, no replenishment on fallback |
| InferenceTrace / replay | redacted model/schema/attempt metadata, offline fake provider |

Decode pipeline: receive bounded UTF-8 → retain bounded prefix → validate field delimiters and scalar widths → emit provisional snapshot → final EOF/shape validation → publish typed prediction. Strict mode disallows duplicate keys, extras and malformed strings; recovering allows only enumerated repairs with audit metadata. Bound work as well as bytes (rescan reference costs O(chunks × cap); native target incremental). A malformed final stream invalidates earlier provisional views.

Provider interface lifecycle: open consumes an admission credit; next receives cancellation; close settles ownership synchronously or returns an explicit cleanup receipt in advanced adapters. Cancellation selects a terminal outcome once; late data is ignored. Retry only transient transport errors within the original deadline/credit; no retry after tool commit without reconciliation.

Compose with native structured concurrency by adapter, not duplicate scheduling. On single-thread guest execution, asynchronous I/O may complete elsewhere but guest heap mutation remains on its admitted carrier. No borrowed capability retained across suspension unless existing ownership rules prove it. Supervised durable actors persist model/schema/version, receipt IDs and epoch; avoid serializing live device handles or grants. Re-acquire on restart; no replay of side effects.

Reference limit: 32 required scalar fields, 8 KiB prompt, 16 KiB response, 128 chunks, 8 attempts, 60s deadline and bounded receipt ledger. These are trial host ceilings, not mandatory language limits. Production profiles must budget real physical allocations, continuation frames, device buffers, parser work and lifecycle cleanup. JS promises/GC are host behavior only. Reference support for verified facts, durable journals, token accounting, native stackless continuation and real providers is pending.

