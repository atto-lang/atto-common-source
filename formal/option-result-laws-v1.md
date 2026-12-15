# Scalar Option/Result helper laws v1
Abstract manually translated tagged-value model of the shared scalar helpers in core/option.atto (Git blob 34fad60e763c6d2c5087c5ccc727842265700c75) and core/result.atto (1fa012df055d3184dfeaf897986617baa56eaed6). Mathematical payload integers are restricted to signed i64. No compiler refinement, ABI, generic types, ownership or runtime proof is claimed.

Eight universal counterexample queries return UNSAT: Option round trip, Option choice associativity and identity, Result choice associativity and left-success preservation, conversion/choice commutation for a common error, fallback agreement, error fallback, from_bool semantics, absent error payload preservation. Three SAT witnesses demonstrate distinctions. The runner replays three actual definition mutations (right bias, constant error, always present), compares every ordered outcome and rejects stderr.

Local libZ3 4.13.3.0 replayed the exact model and all three mutations: 11 baseline and 33 mutant outcomes. Hosted runner and actual unchanged-source guest parity are separate requirements.
