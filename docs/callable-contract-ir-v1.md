# Shared callable contract IR design

Tracks #481 and atto-lang/atto-spec#992–997.

Represent min/max invocation counts, escape, capture ownership, context, suspension and retirement independently. CFG joins widen bounds conservatively; unknown indirect targets cannot prove exactly once. Track consuming invocation and cleanup on all exits. Reconcile legacy common-source #289/#281 and spec #992/#993/#997.

Draft design only. Exact-diff reconciliation and implementation outstanding. Full AOT, automatic zero-GC reclamation, stackless continuations, actor isolation and both guest scheduling modes required. NOT_EXECUTED.
