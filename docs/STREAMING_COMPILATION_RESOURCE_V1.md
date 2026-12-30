# Proposed streaming compilation resource contract v1

Status: proposal and abstract reference model only. Existing compiler admission profiles and ceilings are unchanged.

The pinned original Zorde guest contains 32,569 bytes, 7,725 tokens and 46 declarations; largest declaration 778 tokens. The current Cranelift scalar profile limits are 16,384 bytes, 4,096 tokens, 16 declarations and 512 tokens per function. Streaming alone cannot change total work admission.

Separate cumulative work budgets (source bytes, tokens, declarations, lowered operations, linking work) from peak retained storage (token window, active declaration arena, symbol metadata, staged artifacts). Counters never refund cumulative work when a window is consumed or an arena is freed. Charge before mutation with checked subtraction; failed admission aborts, discards staged artifacts and never publishes. No fallback to a less restrictive profile after admission failure.

A declaration is staged only after full syntactic/type/ownership/ABI/resource validation and window retirement. Sealing requires complete input, no active declaration and all admitted declarations staged. Publication requires sealed input plus independent whole-unit link verification, including every call target and duplicate symbol rejection. The abstract model treats these checks as trusted events and does not implement a lexer, parser, allocator or linker.

The proposed future profile must specify explicit total and peak limits and bind receipts to profile, source hash, compiler head, emitted object hash and observed resource accounting. Do not infer new numeric production limits from the fixture. Preserve ordinary/matcher profile gates, typed evaluation order and checked failures. A backend must qualify resource instrumentation and full semantic refinement before enabling the new profile.

The small finite model uses abstract byte/token/declaration events, independent caps, window consumption, verified staging, sealing, publish, and abort. Its finite bounds are not production caps. Mutation controls test refunding cumulative token work, exceeding peak window, unverified staging, early publication, aborted staging retention and terminal retry.
