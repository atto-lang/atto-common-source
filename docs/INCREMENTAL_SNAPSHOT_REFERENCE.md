# Authenticated reference query snapshots

Persist only clean successful query values and their forward dependencies.
Restore reconstructs the reverse index, checks canonical data, fingerprints,
closed edges and acyclicity, then applies the caller's complete current fact
inventory (including removal). No cached query is treated as valid for edited
facts merely because it was signed. The context must bind reviewed installation,
owner, unit and semantic schema. A trusted signing authority is assumed.

Single-writer, trusted local directory: temporary same-directory file, file
fsync, atomic replace, directory fsync. A pre-replace failure keeps the old
snapshot. A failure after replace can leave the new snapshot visible; do not
claim power-loss certification or independent monotonic rollback authority.
Bounds: 8 MiB payload, 8192 nodes/facts, 65536 edges, graph depth 64. This
experimental reference stores JSON model values, not actual checked HIR/MIR
or native compiler artifacts. No backend parity, zero-GC or AOT claim.

The existing writer also enforces the reader's identity and per-node value
bounds before replacing the previous generation. The failure-injection
regressions distinguish a failed file fsync (old generation retained), a
failed replace (old retained), and a failed directory fsync after replace
(new generation visible, durability uncertain). The test covers process-level
observations only, not an actual power-loss simulation.
