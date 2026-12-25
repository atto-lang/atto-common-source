# Actor-per-key shard routing contract v1

`stdlib/core/shard_route.atto` is the shared, backend-neutral definition of
keyed actor shard selection:

    shard(digest, count) = (unsigned big-endian 256-bit digest) mod count

- `digest` is SHA-256 of the actor key's canonical identity bytes, passed as
  eight 32-bit words `w0..w7` (`w0` most significant).
- `count` is the fixed virtual shard count, `1 <= count <= 2^31 - 1`.
- Out-of-range inputs return `-1`. No actor may be activated on `-1`.
- The index is a routing projection only. Digest equality is never actor
  identity or authority. Placement writes are fenced by
  `shard_placement_accepts(owner_epoch, table_epoch)`.
- The module never divides by `count`. Eight conditional subtractions of
  `count * 2^k` reduce `256 r + b`, which stays below `2^39`
  (`verification/formal/shard-route-ladder-v1.smt2`: 5 unsat, then 3 sat).

## Vectors

`shard-index-vectors-v1.json` is a byte-for-byte copy of
`atto-platform-conformance` `contracts/atto-theatre-shard-index-v1-goldens.json`:

| | |
|---|---|
| Git blob | `e2d4808a399311237828e7ab5f4e9463894a50c8` |
| SHA-256 | `f67062a5c35f230aae42750acfcf5f264fec131d8fd160b05bab2a7ae9e926fd` |
| Source commit | `cdb5f8397b5cb64915fc84318a9b7648983ac70b` |

The file has 13 digests and 12 counts, so 156 cases. The same corpus is used by
Java `TheatreShardIndexV1`, `verification/theatre_shard_index_v1.rs` in
atto-source.rs and atto-source.cranelift, and atto-spec
`tests/theater-shard-index-v1.smt2`. Re-vendor the file whenever the
conformance goldens change. The test pins the SHA-256.

## Evidence level

`tests/actor-shard-route.test.mjs` compares the goldens against a BigInt
reference, and against the module's own source text evaluated with checked
signed-64-bit arithmetic. It also runs 400 randomized cases, fail-closed
inputs and four mutation controls. This is HOST evidence. Every backend must
still compile and execute `shard_route.atto` against this vector file before
its row in `contracts/library-layers-v1.json` can leave `NOT_EXECUTED`.

Related: `stdlib/core/deploy_route.atto` buckets the same key with a salted
splitmix64. A 1% canary therefore samples every shard; it does not pin whole
shards to the candidate.
