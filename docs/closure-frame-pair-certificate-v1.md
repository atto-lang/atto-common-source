# Candidate closure frame pair-certificate v1

This is a portable reference contract for a restricted future typed-MIR producer. It is **not** a ratified language rule, production compiler integration, or proof of the source-to-MIR mapping.

## Input and proof scope

A complete, trusted CFG for one activation, with 1–32 stack cells and 1–128 nodes. Each node is exactly one of begin(cell), use(cell), drop(cell), nop, suspend, exit; all possible normal and exceptional successors must be included. Entry is node zero with no live cells. A begin publishes a fully initialized cell, drop completes destruction before the outgoing edge. An operation that can fail or suspend during initialization/destruction needs explicit lower-level state and is outside this contract. No hidden calls, aliasing, recursive activation identity, concurrency, escaping addresses, path guards or coroutine frame layout. Unknown behavior must be refused or lowered conservatively.

Cell geometry uses canonical unsigned 64-bit decimal strings for capacity, baseAlignment, offset, size, align. Sizes are nonzero; alignment is a power of two dividing baseAlignment; the independent ABI guarantee must align the physical frame. Bounds use offset <= capacity and size <= capacity - offset.

A certificate carries version atto-closure-frame-pair-certificate-v1 and masks. For each cell i in ascending order, emit its singleton projection followed by pairs (i,j) for j > i in ascending order. Each projection supplies one mask per CFG node. Mask bit s asserts that projected live-state s may reach that node (singleton states 0–1, pair states 0–3; low bit of state is i, high bit is j).

## Inductive safety argument

1. The empty state is admitted at entry for every projection.
2. For every admitted projected pre-state, the transfer checks relevant begin/use/drop validity and requires empty projected state for suspend/exit. Each outgoing edge must admit the computed projected post-state.
3. Every pair with overlapping byte intervals forbids simultaneous liveness in both pre- and post-state. Every singleton checks operations even when no other cell exists.
4. Induct on the length of a finite execution prefix. Its concrete state projected to every singleton and pair is admitted at entry. An admitted state cannot execute an invalid lifetime operation: the corresponding singleton would reject. Any simultaneously live overlapping cells would be rejected by their pair. The next concrete projected state equals the projected transfer because each op affects at most one cell and there are no hidden effects. Edge closure preserves admission. Suspend and exit cannot retain a live stack cell because its singleton would reject.

Thus acceptance implies no overlapping live storage, invalid use/double begin/double drop, or live stack cell at explicit suspension/exit for the supplied graph. Cycles are covered by finite-prefix induction; termination, fairness and eventual drop on nonterminating paths are **not** established. A pairwise certificate preserves correlations that simple per-cell may-live unions lose. It may conservatively reject a safe graph. The certificate producer is not trusted; a verifier need not establish least fixed point to prove safety.

The certificate has O(nodes * cells²) masks; validation is O((nodes + edges) * cells²). Geometry is exact unsigned arithmetic; physical placement and complete typed-MIR extraction remain separate obligations. The reference assumes plain decoded JSON, not adversarial JavaScript objects.

## Run

node tests/closure-frame-pair-certificate-v1.mjs

An independent concrete-state byte-occupancy interpreter checks the bounded exhaustive models. The suite also checks branch correlation, edge omission, malformed geometry/certificates, high unsigned bounds and weakened overlap verification. These tests do not certify any backend binary.
