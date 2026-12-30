# Conditional-tree compositional induction (reference)
Companion to merged #260, the depth-two conditional reference. This model treats an outcome as either a signed 64-bit value (bit pattern) or a fault identity, and an observation as an ordered trace plus outcome. The node condition is observed once; if it fails, no descendant is observed. Otherwise the Boolean result XOR polarity selects exactly one child.

## Induction argument
Base: a leaf has its given trace and outcome. Two implementations that agree on a leaf's summary agree on its observation.
Step: assume the two child summaries agree for each smaller subtree and that the two implementations agree on the condition evaluation and polarity. O1 shows the parent summaries agree, independent of child trace lengths or outcomes. O2–O7 establish fault priority, unselected subtree noninterference, selected outcome and precise ordered trace. By structural induction the summary equivalence extends to every finite conditional tree under these assumptions, with no fixed depth bound.
This is a compositional abstract proof, not a proof of compiler translation, guest execution, dynamic state/effects, arbitrary loops, or call stack/resource bounds. In particular, matching node condition and leaf semantics and the implementation's correspondence to join are hypotheses, not established properties. Unique event IDs are assumed when using traces to distinguish actual visits.

## Replay
Run z3 -smt2 formal/conditional-tree-composition.smt2. Require seven UNSAT outcomes followed by four SAT controls in order; reject unknown, error and timeout. The controls distinguish wrong polarity, eager unselected evaluation, duplicated condition and ignored condition fault. Solver replay is pending until a stepful hosted result is recorded.

Exact model blob: 3610ddb2e2a49dadde250f95f8e6f55a9a4bc5d1.
