# Incremental reference v2: compact fingerprints and revision validation

The model stores direct child digests for inline, object and link outputs rather
than recursively copying entire dependency expansions. This changes the model
output schema (default v2) and is not a production compiler cache format.
All actual edges still go through the query engine. The successful validation
stamp is local to a monotonic input revision; a changed/deleted fact increments
the revision, and a failed query never receives a current stamp. The active
cycle guard precedes the fast path. Repeated reads within a revision avoid
re-traversing the graph; cross-revision red/green checks retain semantic reuse.
Input mutations are not permitted while computing queries. Single-threaded
reference only; production requires bounded memory, transactional revisions,
complete dependency capture, concurrency and authentic cache admission.

SMT fixture expected: 5 UNSAT, 2 SAT, 1 UNSAT. The collision-free Merkle and
immutable-revision properties are assumptions, not independently established
cryptographic or compiler proofs. No machine AOT or runtime GC certification.
