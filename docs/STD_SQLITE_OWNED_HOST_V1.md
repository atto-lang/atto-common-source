# std.sqlite owned host ABI candidate

Status: proposed, not a normative language or guest implementation. See [atto-db #45](https://github.com/atto-lang/atto-db/pull/45). This file complements the actor persistence interface and async I/O ABI; it does not replace them or elect actor owners.

The compiler must reject copying, serializing, sending or returning a raw database/statement/transaction handle across actor boundaries. The runtime must validate the authenticated actor incarnation and unique resource issuer, check capabilities before side effects, and fence old completions before publishing an ACK. Network awaits may not retain an active SQLite transaction or borrowed row. A cancellation does not release an in-flight transport slot until the old request drains or its transport is conclusively closed.

Durability, local commit, remote acknowledgement and ownership election are independent guarantees. Only durable operations may be sent by the v1 push reference. Browser/Wasm storage and Mini have profile-specific provider admission; never silently replace durable storage with memory.

The machine-readable candidate supplies stable acceptance IDs for all nine compiler backends. Each backend must execute the same positive and negative guest behavior through its real provider and record exact toolchain and source receipts. Host gate tests are interim evidence only.

## Host evidence ledger (not guest qualification)

The native SQLite reference and Java host gate now have local exact-file execution receipts; the Rust gate is implemented but not executed. See `hostReferenceEvidence` in the candidate JSON. All nine compiler guest status cells remain NOT_VERIFIED. Java uses signed positive 64-bit owner fields, Rust uses positive u64; restrict common test vectors to the intersection until numeric wire representation is standardized. This is not a zero-GC certification: Java's host reference uses managed objects and synchronized callbacks. Runtime providers must prove nonblocking carrier behavior and cancellation separately.

## Exact hosted host qualification update

The public atto-db provider at `72a78b82` was mirrored without credentials into praxonne/atto-ci; all 145 blobs, 188 entries and the root tree matched. [Hosted run 47985385608](https://github.com/praxonne/atto-ci/actions/runs/47985385608) passed all 13 recorded steps, with strict JDK 21, native sanitizers, receiver/key-rotation models and existing PostgreSQL receiver integration. Rust #1630 `8782e6ef` passed [scoped hosted run 47985862438](https://github.com/praxonne/atto-ci/actions/runs/47985862438): three ownership-gate tests and two actual SQLite native tests against the exact provider, not a full Rust tree. Java #3352 `41da90e0` imports five byte-identical tested Java files with local JDK21 JNI and crypto receipts. All nine guest cells remain NOT_VERIFIED. Persistent fences protect participating local connections, not distributed leader election. The authenticated receiver is SQLite, not the PostgreSQL receiver. Default browser/WASM feature set stays unchanged.

## LLVM, Cranelift and .NET host profiles

LLVM #1898 `a16da4e5` and Cranelift #782 `8de6f6a8` pass scoped [run 47987403739](https://github.com/praxonne/atto-ci/actions/runs/47987403739) (one CMake C++ host test, two Rust 2024 native tests). .NET #907 `bb4da328` passes scoped [run 47988129425](https://github.com/praxonne/atto-ci/actions/runs/47988129425), JIT and actual NativeAOT Linux x86-64 ELF execution, 256 traces / 1,024 transitions / 1,039 assertions per profile. Four compiled C provider mutants fail expected assertions; original passes. All use the full verified public provider tree at `72a78b82`; only scoped compiler-repo host files are mirrored. No guest qualification, no full compiler or network claims. Rust current branch `e77f167a` preserves main's owner-lease runtime registrations; older scoped receipt remains labeled with its actual tested source revision. Source-owned LLVM, Cranelift and .NET workflows queued with zero steps at inspection. All nine guest cells remain NOT_VERIFIED.

## JS, WASM and Forge host profiles

JS #912 `1da62734` and WASM #824 `9118cc9a` share three identical files, tested once in [run 47989480047](https://github.com/praxonne/atto-ci/actions/runs/47989480047): 256 traces, 1024 transitions, 1042 assertions and 17 additional fault assertions. Node-only independent SQLite schema, actual WAL/FULL readback, private memory import, hand-encoded Wasm fixture, trigger rollback and postcommit SIGKILL replay. Not the canonical native storage format or compiler-generated guest. Forge #961 `9a1bc43f` shares the exact C++/CMake host files and pinned provider with LLVM; 1/1 passed in the same run. Wasmtime private integration #53 `d87241a7` includes six disjoint current-main atomic proof paths; prior native/SQLite issuer CI zero steps, no private export. All nine guest status cells remain NOT_VERIFIED.
