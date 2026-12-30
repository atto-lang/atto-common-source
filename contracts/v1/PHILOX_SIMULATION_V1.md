# Philox simulation streams v1 (candidate; host-only)

Source: Random123 published Philox4x32-10 known-answer vectors
https://github.com/DEShawResearch/random123/blob/main/tests/kat_vectors .
The candidate fixes ten rounds, a two-word 64-bit simulation seed, four
32-bit counter words, and four output lanes. This is NOT a secure RNG.

Proposed coordinates: counter words in order are low32(block), high32(block),
low32(stream), high32(stream). A simulation stream ID is assigned by a
deterministic logical namespace, not a thread ID or scheduling order.
A block index is an unsigned 64-bit integer. Output lane is in 0..3.
Encode words little-endian if a byte representation is required. Keep seed,
algorithm version, stream, block, lane and exhaustion in replay metadata.
Do not conflate replay metadata with secret entropy or key material.
Stream allocation must enforce unique logical IDs within a simulation seed
domain; actor snapshots must not accidentally duplicate state ownership.
The low-level next_block check returns failure at the maximum index; a
future stateful consumer must record exhaustion and not emit the final block
again. No mutable consumer or allocator is implemented here.

Proof argument: split and concatenate are mutual inverses on u64 values.
Consequently different (stream,block) pairs cannot encode the same 128-bit
counter. For a fixed round key, each Philox round is bijective: both odd
multipliers are invertible modulo 2^32, so the low product words uniquely
recover the two multiplied input words. The high products and round keys
then uniquely recover the two remaining words by XOR. Composition of ten
bijective rounds is bijective for each fixed seed. This proves distinct
encoded counters yield distinct complete 128-bit blocks for a fixed seed,
not unique individual words, statistical independence, security, or
noncollision across distinct seeds. The pure function of logical coordinates
also makes block evaluation independent of evaluation order; global simulation
replay requires additional deterministic input, event, and state contracts.

Executed local evidence: C11 GCC -O2 -Wall -Wextra -Werror with UBSan
(-fno-sanitize-recover=all) passed three Random123 KATs, 36 coordinate
boundary round-trips, 4096 reordered block evaluations and counter exhaustion.
Node BigInt oracle passed the same three KATs and compared all 4096 complete
blocks (16384 words) with C. Exact tested source blobs:
- contracts/v1/philox_simulation_v1.c: c7a617aeee24690c0f158490bc7d360151f3cb88
- contracts/v1/philox_simulation_v1.mjs: a67db3fdffae2372155620bbd6d5a3c2cbb343bb

Next: typed guest adapters, unsigned multiplication lowering, canonical
byte order, bounded stateful consumption, deterministic stream allocation,
independent statistical tests and benchmarks. Every backend including
Java, LLVM, Wasm, Forge, .NET, Cranelift, Rust, JS, HDL, realtime, Atto and
embedded must report actual guest/AOT receipt before parity is claimed.
The mathematical argument is not a machine-checked theorem, statistical
qualification, performance benchmark, or production security approval.
