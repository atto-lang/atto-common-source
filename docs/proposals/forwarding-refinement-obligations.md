# Forwarding refinement obligations (draft)

This is a mathematical proof outline, not a mechanized proof or production implementation.

## Model
Let G be a finite immutable checked function graph at revision R. Each admitted forwarding edge f -> g has the same full callable contract and is observationally silent, preserves the ordered argument tuple and returns the result of g unchanged, including exceptional outcomes. Silence includes resource accounting, scheduling, cleanup and frame observability; if it cannot be established, the edge is inadmissible. The caller edge to the terminal must independently pass production admission.

## Conditional refinement theorem
For a finite admitted path f0 -> ... -> fn ending in a non-forwarding body, evaluation of f0 with already evaluated operands a has the same observable trace and outcome as evaluation of fn with a, assuming the edge obligations above and a stable revision. Proof outline: induction on path length. At length zero the evaluations are identical. At the successor step the first edge preserves operands, contributes no observable transition, and propagates the remaining evaluation unchanged; apply the induction hypothesis to the suffix. Divergence of the terminal is preserved under the same assumptions. This does not establish the edge obligations from actual MIR or prove equivalence under an arbitrary scheduler.

## Termination
Each accepted forwarding step inserts a previously unseen function identity and consumes one hop from a finite budget. The remaining budget is a natural-number ranking function; revisits and exhaustion reject without a partial rewrite. Terminal inspection does not consume another hop.

## Transaction requirements
A proposal must bind the immutable checked graph revision, caller identity, exact call-site identity, original target, ordered operand identities, full callable contract and relevant linkage/version assumptions. At commit, under the compiler's mutation synchronization, revalidate all dependencies and original call identity; reject stale or missing evidence. Publish the replacement atomically or leave the original unchanged. Re-run production MIR validation. No symbol deletion is authorized by this transaction. A global revision is sufficient initially; finer-grained invalidation requires its own proof.

## Qualification gates
- [ ] Mechanize the conditional path theorem and termination argument.
- [ ] Derive edge obligations from checked MIR; prove extraction soundness.
- [ ] Model stale revision, changed operand, changed target and failed validation; assert no partial publication.
- [ ] Compare guest optimized and baseline traces including exceptional and divergent behavior where testable.
- [ ] Inspect emitted calls and retain externally observable wrapper identities.

Coordinate atto-spec #625 and atto-platform-conformance #1747. This outline does not claim backend parity.
