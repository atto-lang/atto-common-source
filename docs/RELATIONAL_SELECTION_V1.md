# Relational selection v1 — candidate
Status: SOURCE_CANDIDATE_NOT_COMPILED. No backend is certified.

Canonical query example (proposed Table member API, not executable evidence):
```atto
const overdue = invoices
    .where(|i| -> !i.paid && i.dueDate < today);
```
The contextual lambda arrow is mandatory for this example. Do not accept the
arrowless spelling as equivalent. Existing collection filter/map/reduce in
library/ores.core/collections.atto and legacy common-source #283 are the
collection foundation; do not create a competing callback ABI.

This increment adds allocation-free ordinal/count admission to core, an
actor-owned byte-per-row selection vector to alloc (sealed OwnedBytes
boundary, as used by ByteRegion; no alloc-to-alloc dependency), and an allocation-free count consumer to std. These are candidate
sources outside the previously pinned canonical byte registry until guest
qualification and inventory review. No generic Table, cursor, SQL planner,
or persisted index is implemented. Ordinals are not row identity: do not use
a mask against a different snapshot, generation, or actor; future table binding
must enforce that invariant. No mutation or suspension during count. No ambient
allocation outside the sealed allocator. Bound count by signed i64.

Next: bind snapshot identity, implement borrowed typed cursor and stable filter
over existing combinators, negative borrow/effect and allocation-budget guests,
then equivalence of indexed and scan selection (duplicates/order/nulls).
Coordinate with shared SQLite #289; this patch does not introduce a database ABI.

Evidence: bounded host reference checks 8191 mask states,
90114 transitions, 125 boundary tuples and
3 rejection controls. Initial SMT-LIB obligations extended below. All guest execution is NOT_EXECUTED.
Backend owners: Java, Rust, LLVM, .NET, Cranelift, JS, Wasm, Forge, Wasmtime;
also self-hosted Atto, HDL and realtime where supported. Each backend requires
exact-head real positive/negative guest receipts, never simulated byte parity.

## Hardening increment

- Alloc imports only core; storage remains private and actor-owned by the proposed sealed allocator.
- Negative lengths and noncanonical bytes (2..255) fail closed. No raw handles are exposed.
- The synthetic index model admits only immutable, exact-snapshot-bound handles,
  uses binary search on a sorted index, then restores input ordinal order.
  Duplicate keys are retained; null keys are excluded from the explicit inclusive
  integer range profile. This is NOT SQL three-valued logic in general, nor a
  production index or proof of snapshot authority in the Atto source.
- Host model: 5461 row vectors, 136525 range/scan comparisons,
  256 flag cases and 5 targeted controls.
- Solver: Z3 4.13.3.0 executed the five independent queries locally (3 UNSAT, 2 SAT);
  SHA-256 of SMT-LIB text: 1da0f8f11afe70e1814b70d0a82c93dbde797c80f8094c3626d174bfa601bd95.
  These are arithmetic/flag obligations only, not a proof of compiler lowering.
- Keep all backend guest cells NOT_EXECUTED until real guest receipts exist.
  The next source-level milestone remains snapshot capability binding and
  borrowed typed cursor; never substitute caller-supplied integer identity.

The three source candidates are now registered in the full structural layer inventory (20 entries); the narrower canonical-byte registry remains unchanged. A shared scalar guest candidate and 12-target NOT_EXECUTED matrix are in conformance/relational/. This is a new guest target, not an execution claim.

## Cursor authority reference (2026-12-07)

A cursor is bound to the exact immutable snapshot capability, not a numeric
identifier supplied by the caller. The reference uses distinct opaque owner,
snapshot and cursor handles. Closing or retiring rejects subsequent use;
exhaustion is stable; two cursors do not share position. The reference profile
is synchronous, does not transfer handles across actors and does not claim
to enforce production borrow or allocator constraints.

The bounded oracle executed 241056 histories, 1205280
operations, 851787 rejection transitions and 8
targeted controls. Rejecting an operation preserves cursor state. Snapshot
retirement revokes access to all cursors. These are synthetic host-model
results only, not Atto guest execution.

Local Z3 4.13.3.0 (C API) returned five UNSAT and two SAT results for
formal/relational-cursor-v1.smt2, SHA-256
9a0f7d5af1cfd25fc83a8692e6345d3386fa58a575a9eda4bfa5882c10e986e8.
These obligations establish conditional ordinal arithmetic and admission
predicates, not a proof of capability issuance or compiler lowering.
The SAT controls show admission is feasible and stale generation is possible
without the generation check. The production compiler must bind identity
to an authenticated capability and enforce nonescaping read borrows,
no suspension with a live loan, and safe revocation. All guest cells remain
NOT_EXECUTED.

## Three-valued predicate algebra and bounded fusion (2026-12-07)

New allocation-free core candidate encodes false/true/unknown as 0/1/2 and
invalid as -1. Invalid must be rejected at the admission boundary; a query
must never treat it as ordinary false. This is a narrow SQL-like truth
profile, not an implicit change to Atto bool or nullable semantics.

For pure, total, deterministic, non-suspending predicates over the same
immutable snapshot, retaining only true makes sequential filters equivalent
to a fused conjunction in stable input-ordinal order. Duplicate payloads
remain separate rows. No pushdown across effectful predicates, panics,
nondeterminism, mutation, cancellation boundaries or observable evaluation
order; the reference contains an effect trace counterexample. No runtime
fusion or compiler effect analysis has been implemented here.

Executed bounded host model: {"vectors":66430,"rows":323847,"truthCases":45,"invalid":72,"controls":5,"evidence":"HOST_MODEL_ONLY"}.
Local libz3 4.13.3.0 evaluated four UNSAT obligations and two SAT controls
for the exact SMT text (SHA-256
84cdfe191faa28d303fbee2205f769862738bc2b56f2b169b7054ee18a5acef9).
This is proof of the encoded algebra, not of Atto lowering.

Registered the new core source in the structural layer inventory (21
entries) and a second scalar guest candidate in the shared 12-target matrix.
Every compiler guest remains NOT_EXECUTED.

Short-circuit control explicitly invokes a callback only on true, and detects an eager-evaluation mutant. The earlier reference returned a function object on true and tested only false; this correction checks both arms. The solver blob is 01ce072da02e7b659dc4972084871c1fa74ed696, matching the locally evaluated Git blob.

## Inclusive signed range intersection

Allocation-free core source candidate uses max of lower endpoints and min of upper endpoints. Inverted ranges are empty. No +/-1 arithmetic, no signed overflow at endpoints. This is a pure signed integer profile, not float, collation, SQL NULL or effectful callback semantics. The bounded host model executed 6561 interval pairs, 59049 membership comparisons, and 3 controls including a union mutant. SMT-LIB checks full signed 64-bit bitvector equivalence, intersection existence and empty ranges with expected 3 UNSAT and 2 SAT; solver execution is tracked separately. A third guest candidate is registered for all 12 targets, still NOT_EXECUTED.

## Source-derived scalar qualification

Executed a restricted host interpreter against the actual three core source files and three candidate guest sources, rather than only hand-written semantic models. It admits only a closed scalar grammar (functions, typed arguments, returns, if, expressions and named core imports), checked signed i64 and strict bool operations. Unsupported syntax rejects; runtime type checks apply to executed paths only. It is not a compiler, general Atto parser, or guest execution receipt. Actual source result: {"guests":3,"bounds":819,"algebra":119,"ranges":65610,"controls":4,"evidence":"RESTRICTED_SOURCE_INTERPRETER_ONLY"}. The gate detects an off-by-one source mutant. All native/guest cells remain NOT_EXECUTED.

## Binary search midpoint and progress obligations

For an admitted half-open search interval 0 <= lo < hi <= n <= INT64_MAX, use a checked integer quotient of hi-lo by two, rounded down, then add lo. The model proves safe difference, midpoint, midpoint+1 and strict reduction on either search branch. A SAT counterexample demonstrates why (lo+hi) may overflow before division; another confirms a singleton interval remains admissible. This is a mathematical integer proof, not a proof of Atto division syntax or production binary search correctness. Do not translate div to language / without verified integer semantics. Local Z3 4.13.3.0 C API executed 3 UNSAT and 2 SAT outcomes for SHA-256 0e98e1e4e16ea9bdf61f0323ce8a9776268f07d3385a73c02591f6d1910fbebc, Git blob c4e7db444fe239e09323e71f1a5e0c3708280ebf. Full index partition and comparator proofs remain outstanding.

## Lower-bound partition proof

Under sorted immutable integer keys, consistent comparator, admitted search bounds and the prior partition invariant, advancing lo on pivot < key or reducing hi otherwise preserves the partition for an arbitrary element i. At lo == hi, every earlier element is strictly less than key and every later element is at least key. Two SAT controls expose advancing past equality and dropping the sortedness assumption. Local libz3 4.13.3.0 executed all five queries (UNSAT, UNSAT, SAT, UNSAT, SAT); SHA256 8859842c1981dd7987e566bbe0e2124585b2cf77ce1245a10edc78bb9e320428; Git blob 01683f725ce2254ebdc46a177d54dc417dec49b5. This is a conditional mathematical proof, not verification of production index construction or comparator implementation. See companion backend qualification drafts atto-source.js#913, atto-source.rs#1647, atto-source.llvm#1900; no compiled parity claim.

## Composite index and transactional admission proofs

Recovered from locally executed packages after the API rate limit. Composite range/ordinal sentinel equivalence: 4 UNSAT and 4 SAT, SHA256 f57e3b5c389a1adf7d6e9832c721485be406e619621f968aca93628c5ecec2b2. Transactional counter/admission model: 5 UNSAT and 3 SAT, SHA256 25d1ae5fc68031d0414a39e014cc46714b5fb6a52b2a127145874da256a93029. Both rerun locally with libz3 4.13.3.0. The synchronous local packages also reran 1,388,875 composite comparisons plus 125 edge cases, and 9,604 transaction steps against SQLite 3.46.1 (172,872 indexed queries, 13,080 stale token rejection checks). Those Python reference files are not included in this commit; the SMT files are. Proofs are conditional and do not certify guest execution or concurrent publication.

## Optimistic concurrent publication reference

Stage and allocate immutable candidate outside the publication lock; capture an immutable state under the lock; recheck opaque token identity under the same lock before replacing the single (token,state) pair. Local Python thread tests ran 256 two-writer/one-reader races, 8,192 scan/index comparisons, 512 stale-token rejections and 4 controls. Local Z3 4.13.3.0 returned 4 UNSAT and 2 SAT for conditional two-writer publication model. Source Git blob a374ae0c956ea23c94de3707064167ffd31e48eb, SMT blob e35c3c3facd03446ebe0da8abefd5f898e74e6dd. Host-only tests are not exhaustive interleaving exploration, a lock-free algorithm, allocator qualification or proof of Atto lowering. Readers may complete from the captured immutable state after a later publication, linearizing at the read under lock. Direct hostile mutation of trusted Python internals is excluded. Compiler guests remain NOT_EXECUTED.

## Deterministic publication interleavings

Executed locally against the exact prior Python reference blob a374ae0c956ea23c94de3707064167ffd31e48eb. New source blob 47acf35ed908c13a4613543a722c304768892d9b. Enumerated all 113,400 capture/finish schedules of three writers and two readers, with four representative writer-validity masks (453,600 histories); removing publication revalidation diverges in 166,320 histories. Actual threaded reference checks force all five operations to capture the same publication, then release all 120 completion permutations under three validity masks, 360 rounds and 1,800 operations: 240 successful publications, 120 all-invalid rounds, 720 captured readers, 240 stale rejections. This is finite abstract-state and deterministic host-thread evidence, not exhaustive production interleavings, native allocation or compiler proof.

## Allocation-free composite key order

Candidate core query_key.atto compares signed (prefix,key,ordinal) lexicographically without subtraction. Ordinal validity and uniqueness are separate owner/index invariants. Local bounded host model {"keys":125,"pairs":15625,"triples":1953125,"controls":2,"evidence":"HOST_MODEL_ONLY"}. Local Z3 4.13.3.0 executed five UNSAT and two SAT outcomes for irreflexivity, asymmetry, transitivity, trichotomy, duplicate-key ordinal ordering, positive control and signed subtraction overflow mutant. SMT SHA-256 a59b398812d18d2660d0ea6c1d760d8a02edeea2ab2a7f7e6663551c489aebf3, Git blob e1ee0687101b4f81530362546802e95220558b76. Added a fourth shared fixture and extended restricted source interpreter gate (new source gate NOT_EXECUTED). All compiled guests remain NOT_EXECUTED. This is comparator model verification, not a complete proof of production sorting/index maintenance.

## Incremental composite index maintenance

Recovered the local transactional reference and SQLite oracle. Replaced full index rebuilding with staged bisect/insort removal and insertion of exact (prefix,key,row-ID) entries. A failed batch leaves the original state and token intact; non-string operation tags cannot dispatch user equality. Local SQLite 3.46.1 run: 2,401 histories, 9,604 steps, 6,540 commits, 3,064 rejections, 172,872 indexed comparisons, 13,080 stale-token rejections and 11 controls. Executed blobs: reference 9f26b706f0107638c4a54e58af7c8082f38b83e4, verifier aeb60ff4f39aa1cc5be7e9579d2758544c6e3eb3. Local Z3 4.13.3.0 returned four UNSAT and two SAT for extensional membership replacement, unaffected rows, removal, rollback, missing-removal mutant and positive witness; SMT blob c16b07e062a66baab634b8aefe174c784e1fb381. Synchronous trusted host reference only: copies staged data, not allocation-free, no concurrent publication, durable recovery or production Atto implementation claims.

## Non-recycling owner identity model

Local Z3 4.13.3.0: five UNSAT, three SAT, exact proof blob cde504c6b16082b30f1728edb61d99b95272bd92. Under a single monotonically increasing bounded counter and atomic compare-and-exchange, positive IDs never repeat and exhaustion fails closed. Two UNSAT freshness obligations are intentionally equivalent, one interpreted as incarnation admission. The SAT controls demonstrate reuse and missing-CAS counterexamples. This is a conditional integer model, not a C++ memory-model refinement or production Atto runtime proof. Native C++ fixed-capacity cursor/owner reference is locally qualified but not included in this commit. Do not infer cross-process, cross-DSO, restart, token authenticity, or guest compiler guarantees.

## Recovered bounded native reference and arithmetic obligations

The five exact C++20 source files and a separate native host-reference matrix workflow are now checked in under formal/relational-native-v1. Recovered the two preceding fixed-index and native-cursor SMT files from their integrity-checked local packages, reran using Z3 4.13.3.0 (each six UNSAT, two SAT). Blobs d0f76123ebec541508cc5a3cc52ee2548b5003f3 and 23dbf332a51d350768bed98d3801e64a590bfd28. These are conditional arithmetic/identity models, not implementation refinement. See native reference README for host scope and pointer/count preconditions. Wasmtime qualification draft #78 is development-only; exact-head job 147550747789 runner 0 and steps=[] means NOT_EXECUTED. No production runtime authorization changes.

## Bounded index scalar admission primitives

Added core query_index.atto pure guards for insertion, erasure, cursor interval and advancement, with a fifth guest candidate. Restricted host source interpreter executed five fixture mains and 2916 new signed-boundary guard comparisons, in addition to previous core cases. Z3 4.13.3.0: four UNSAT, two SAT, exact proof blob 609cb8a458b847ba05ba5bcaf6360c914130cc13. These guards are candidate source; not compiler or actual storage-operation execution, no owner or concurrency guarantee. Existing backend fixture pins unchanged.

## Selection storage capability boundary

SelectionMask now composes alloc.ByteRegion, following the existing std.buffer storage pattern, instead of using OwnedBytes directly. The exact repository structural validator accepted its four-source dependency closure and rejected undeclared-edge and wrong-layer mutants. This is a targeted structural check, not full-tree admission or compiler proof. No new sealed-primitive access, no canonical source registry change. Compilation, move/loan behavior, allocation failure and guest verification remain NOT_EXECUTED.

## External owner-bound staging workspace

Host-only C++20 variant of the fixed-index reference, under formal/relational-workspace-v1. Explicit noncopyable workspace bound to table owner, caller supplies exclusive storage; staging overwrites prior scratch before applying each batch. Both native toolchains passed 4096 rollback/retry pairs and 9604 SQLite steps / 172872 indexed queries each; 182476 ordinary C++ allocation-monitored calls per run. Capacity-64 workspace occupies 3104 bytes. Clang O2 workspace implementation frame 216 bytes vs stack wrapper 3144; GCC 56 vs 3120. Reports exclude caller workspace, external callees and whole-stack proof. Z3 4.13.3.0: 4 UNSAT, 2 SAT conditional publication model, exact SMT blob 670ba2ef732f7732af24c4a8bc21d699bbd1fd3a. No secure erasure, simultaneous access, production Atto compilation or runtime integration claim. Hosted CI pending.

## Bounded reversible native transaction journal

Single-owner synchronous host reference at formal/relational-journal-v1. At most eight undo entries, reverse-order restoration of rows, sorted entries, unused tail and ID counter. Generation changes only on successful completion. No state-sized staging copy, concurrent readers, suspension, asynchronous cancellation, secure erasure, crash recovery or production Atto lowering. Both local Clang ASan/UBSan and GCC O2 passed 16,384 full-state comparative histories (3,407 commits and 12,977 rejections), all eight failure positions, one full journal control, 9,604 SQLite steps and 172,872 indexed comparisons each. Capacity-64 maximum reported frames 552/512 bytes, not whole-stack proof. Z3 4.13.3.0: five UNSAT and two SAT on pointwise array inverses and journal bound, not compiled-code refinement. Exact local proof blob 787e2bb9ad504e86cf8df4ff829663c242883743. Hosted CI NOT_EXECUTED.

## Cooperative cancellation and final decision arbitration

Host-only reference at formal/relational-cancel-v1. One-shot atomic ticket, budgeted operation checkpoints and final CAS decision. Cancelled or aborted transactions roll back before returning; late cancellation cannot reverse a winning commit decision. Only ticket is shared, table requires exclusive synchronous ownership. Ticket terminal phase is NOT publication visibility or rollback completion. Local Clang ASan/UBSan and GCC O2 each passed 1536 boundary histories (1050 cancelled, 130 committed, 356 rejected), all nine cancellation checkpoints of an eight-operation batch, 1024 actual request/decision races and two deterministic controls; reran previous 16384 journal histories and 9604 SQLite steps with 172872 indexed comparisons each. Z3 4.13.3.0: five UNSAT, two SAT, exact local blob ec24c7ce945a39f1ad263fcd4790cf86d2306a9f. Conditional transition model, not C++ memory model refinement. No asynchronous interruption, concurrent readers, durable recovery or Atto guest proof. Hosted CI NOT_EXECUTED.
