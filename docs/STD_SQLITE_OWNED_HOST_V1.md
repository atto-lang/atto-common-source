# std.sqlite owned host ABI candidate

Status: proposed, not a normative language or guest implementation. See [atto-db #45](https://github.com/atto-lang/atto-db/pull/45). This file complements the actor persistence interface and async I/O ABI; it does not replace them or elect actor owners.

The compiler must reject copying, serializing, sending or returning a raw database/statement/transaction handle across actor boundaries. The runtime must validate the authenticated actor incarnation and unique resource issuer, check capabilities before side effects, and fence old completions before publishing an ACK. Network awaits may not retain an active SQLite transaction or borrowed row. A cancellation does not release an in-flight transport slot until the old request drains or its transport is conclusively closed.

Durability, local commit, remote acknowledgement and ownership election are independent guarantees. Only durable operations may be sent by the v1 push reference. Browser/Wasm storage and Mini have profile-specific provider admission; never silently replace durable storage with memory.

The machine-readable candidate supplies stable acceptance IDs for all nine compiler backends. Each backend must execute the same positive and negative guest behavior through its real provider and record exact toolchain and source receipts. Host gate tests are interim evidence only.

## Host evidence ledger (not guest qualification)

The native SQLite reference and Java host gate now have local exact-file execution receipts; the Rust gate is implemented but not executed. See `hostReferenceEvidence` in the candidate JSON. All nine compiler guest status cells remain NOT_VERIFIED. Java uses signed positive 64-bit owner fields, Rust uses positive u64; restrict common test vectors to the intersection until numeric wire representation is standardized. This is not a zero-GC certification: Java's host reference uses managed objects and synchronized callbacks. Runtime providers must prove nonblocking carrier behavior and cancellation separately.

## Exact hosted host qualification update

The public atto-db provider at `72a78b82` was mirrored without credentials into praxonne/atto-ci; all 145 blobs, 188 entries and the root tree matched. [Hosted run 47985385608](https://github.com/praxonne/atto-ci/actions/runs/47985385608) passed all 13 recorded steps, with strict JDK 21, native sanitizers, receiver/key-rotation models and existing PostgreSQL receiver integration. Rust #1630 `8782e6ef` passed [scoped hosted run 47985862438](https://github.com/praxonne/atto-ci/actions/runs/47985862438): three ownership-gate tests and two actual SQLite native tests against the exact provider, not a full Rust tree. Java #3352 `41da90e0` imports five byte-identical tested Java files with local JDK21 JNI and crypto receipts. All nine guest cells remain NOT_VERIFIED. Persistent fences protect participating local connections, not distributed leader election. The authenticated receiver is SQLite, not the PostgreSQL receiver. Default browser/WASM feature set stays unchanged.
