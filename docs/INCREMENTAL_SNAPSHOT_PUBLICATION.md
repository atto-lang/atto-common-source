# Snapshot publication interruption checks

Single-writer reference snapshot qualification terminates actual child
processes before/after file fsync and before/after directory fsync. The
visible destination must contain the complete old generation before rename
and complete new generation after rename; current independently provided
facts still invalidate old results. Interrupted writers can leave temporary
staging files; cleanup is outside this test's scope.

The bounded SMT model enumerates legal stage and crash transitions for one
publication. It permits either complete generation after rename but before
directory sync, and only the new generation after a durable commit. It
assumes atomic same-directory rename and file/directory sync durability.
Process termination is not power-loss simulation, nor a proof of those
filesystem assumptions, concurrent writers, or rollback protection.

Publication now uses the same graph closure, acyclicity and depth admission as restore. A bottom-up warm graph exceeding the persisted depth limit is a valid in-memory computation but cannot replace a restorable generation. Canonical serialization uses a bounded output buffer; this does not bound the live graph or each individual encoder chunk. The byte format remains unchanged.

A finite exhaustive differential now enumerates all 27 ordered three-declaration graphs (each possible edge absent, ordinary or inlined), all 729 graph transitions, and 243 single body/signature/effect edits. Both target outputs are compared against fresh reference evaluation; graph transitions exercise both live and restarted engines. Semantic edit tests independently derive exact typed and inline-closure object recomputation sets. This does not enumerate arbitrary graph sizes, cycles or actual compiler semantics.
