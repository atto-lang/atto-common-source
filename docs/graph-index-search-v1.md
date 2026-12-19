# Propose std.graph, std.index and std.search for workspace queries

Draft proposal · NOT_EXECUTED · No implementation or backend support claimed.

## `std.graph`

Define NodeId relative to a workspace and an object kind. An EdgeKind declares allowed endpoint types and whether unresolved targets are permitted. Validate both endpoints on `link`. Persist authored edges with the source revision. Derive `backlinks` by reversing those edges. A rename preserves identity. Reject deletion of a required target unless dependent edges are removed in the same transaction.

`traverse` uses a visited set, stable edge order and explicit depth, node and byte limits. Return a continuation bound to the revision, query and scope on truncation. Recheck authorization at every page. Hidden nodes cannot act as traversal bridges.

## `std.index`

`apply_delta` accepts a contiguous change range from the current watermark. Duplicate identical ranges are harmless. Gaps require catch-up or `rebuild`. Replace changed documents, outgoing edges, backlinks and postings atomically with the watermark. Build a replacement generation off to the side, catch up changes and publish only after validation. Retire old generations once readers release them.

Keep compiler facts from AttoIndex separate from authored links. A note mentioning a function cannot establish a compiler-resolved call. Preserve compiler revision, certainty and coverage gaps on imported facts.

## `std.search`

`search_text` pins tokenizer version and stable ID tie-breaking. Optional `search_semantic` pins model revision, dimensions, metric and preprocessing. Return unsupported for a missing provider and reject mixed model generations. Require separate permission before transmitting content to an external provider.

Filter access before ranking, counts, snippets and pagination. Bind result pages to an index generation and invalidate on permission changes. Return the indexed revision on every page. Strict reads report lag when behind.

## Worked check

Create A → B → A, rename B and then remove A’s edge. A depth-limited traversal terminates, B retains its identity and the final reverse lookup for B is empty. Compare incremental and clean rebuild results at each revision. Use a fixed vector fixture for exact ranking tests and declared recall thresholds for approximate search.

## Integration

Follow [shared source pinning](SHARED_STDLIB.md). Portable units belong under `stdlib/`. Backends own host adapters and capability admission. Use statically selected codecs, bounded allocation and explicit cleanup. Suspending operations must release resources on cancellation in single-threaded and multithreaded guest modes.
