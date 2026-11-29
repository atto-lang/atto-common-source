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
