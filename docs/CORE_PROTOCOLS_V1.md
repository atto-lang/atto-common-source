# AttoLang compiler-owned core protocols v1

Status: **source declarations added; executable backend conformance remains unverified**.

## Which contract to use

`stdlib/core/io.atto` holds the contracts for calls that never wait: `Reader`, `Writer`, `Readable<T>`,
`Writable<T>`, `Flusher`, `Closer` and the byte views. They are the ones shared units implement.

`stdlib/std/async_io.atto` holds `Readable<T>` and `Writable<T>` for calls that wait, with channels as
either. `stdlib/std/stream_io.atto` turns a waiting source into a stream and back. Java, Graal and .NET
run both. The traits on this page are an older description of the waiting forms, which return a
`Future`. New code does not use them.

`stdlib/core/collection.atto` holds what collections share: `Sized`, `Bounded`, `Clearable`, `Indexed<T>`,
`Front<T>` and `Back<T>`. `stdlib/core/ordering.atto` holds rule objects that compare or hash a `T`:
`Equality<T>`, `Order<T>` and `Hasher<T>`. A class with one natural order still uses `Eq`, `Ord` and
`Hash` from this page.

Declare a shared interface here once, as `.atto`. A compiler may need work to accept it, but no
compiler repository keeps its own copy.

## Import identity

The compiler-owned import namespace is `ores.core/*`, not `ores.std/*` or the
legacy `std/*` alias. The canonical guest declaration source is
`library/ores.core/protocols.atto`, with an identical `.atto` resource in
`oreslang-source.java`. Both must retain the same Git blob identity. User
filesystem paths and `ORES_PATHS` may not shadow this compiler authority.

Example import selectors:

```atto
import trait Read from "ores.core/protocols";
import trait Write from "ores.core/protocols";
import trait Source from "ores.core/protocols";
import trait Eq from "ores.core/protocols";
```

This surface declares *protocol signatures* and does not automatically provide
implementations, dynamic typeclass dictionaries, I/O providers, or actor/scheduler
capabilities. Java's existing trait parser and core import pipeline are the
first explicit admission gate. Every backend needs its own executed compiler
proof before support may be called verified.

## Core protocol groups

- Value: `Eq<T>`, `Ord<T>`, `Hash`, `Clone<T>`.
- Byte I/O: `Read<E>`, `Write<E>`, `Flush<E>`, `Close`, `AsyncClose<E>`, `Seek<E>`.
- Typed streaming: `Source<T,E>`, `Sink<T,E>`.
- Iteration: `IntoIterator<T>`, using existing compiler-owned `Iterator<T>`.
- Requests: `Service<Request,Reply,E>`, a non-authoritative request/reply surface.
- Fallible conversions: `TryFrom<Src,Dst,E>` (no implicit coercion).
- Composed capabilities: `ReadWrite<E>` and `Transform<I,O,E>`, inheriting only verified signatures.
- Bounded batch admission: `BatchWritable<T,E>`, all-or-error.
- Optional provider-neutral storage: `KeyValueStore<K,V,E>`; no filesystem/network/actor-state authority.

Do **not** declare `Sendable`, `Shareable`, `Copy`, `Drop`, `Receives`
or `Supervisor` / `ActorLifecycle` as ordinary, forgeable user traits. They are compiler/runtime
authorities and require safety proofs. A `Service` implementation never grants
mailbox access or permits an actor to intercept its own panic.

## Safety rules

1. `Read.read_async(max_bytes)` resolves to `Result<Option<Array<u8>>,E>`;
   `None` is EOF, not a zero-length chunk. Providers enforce a positive,
   bounded maximum; no returned view may outlive its source storage.
2. `Write.write_all_async(bytes)` takes ownership. Success means the entire
   byte sequence was accepted according to the concrete writer's contract;
   it is **not** evidence of durability. Partial progress requires a future
   explicit remainder/receipt API.
3. `Source.next_async` has one pending pull, no eager work and backpressure;
   `None` is terminal EOF. `Sink.send_async` must use bounded admission
   and must distinguish admission from processing and durable acknowledgement.
4. `Close` releases only immediately retireable resources; `AsyncClose`
   waits for completion of required asynchronous cleanup. Neither may turn
   cancellation into an unbounded wait.
5. `Seek.seek_async` uses an absolute, non-negative byte offset; invalid
   positions must fail with `E`. `Ord.compare` and `Eq.equals` must be
   consistent. `Hash.hash_value` must agree on equal values in one domain.
6. A backend must not implement `*_blocking` on top of a blocking host call,
   blocking worker pool, spin loop, `Future.get`, or `join`. Only a verified
   continuation-suspending nonblocking provider may expose that spelling.
7. Ownership and actor state rules always take precedence over a user-supplied
   behavioural trait. Captures across future suspension must pass loan and
   lifetime checking. `Close` is not a replacement for compiler-owned `Drop`.

The new source-only declarations have the same proof boundary as the original
14. They do not imply implemented codecs, storage providers, async formatting,
stream adapters or actor behaviours. `Iterator<T>` and `AsyncIterator<T>`
remain compiler-owned public types per the generator contract.

## Evidence tiers

- **Source integrity**: identical Git blobs, explicit import identity and
  manifest signatures; no compilation is implied.
- **Java guest admission**: parser, type checker and linked core imports pass
  real JUnit tests on the exact head.
- **Backend execution**: independently linked and executed guests for Java,
  LLVM, Wasm, Forge and .NET; native AOT and zero-GC claims require separate
  target-specific proof.
- **Runtime safety**: negative tests for forged markers, invalid ownership,
  overlapping pulls, double closure, actor panic suppression, unbounded
  backpressure and blocking host I/O.

All five backend evidence fields in the manifest remain `NOT_EXECUTED` until
an actual run with executed job steps, exact source SHA and observed guest
results is recorded. Failed zero-step CI is not a compiler failure or pass.

## Integration hold

The existing draft canonical source ledger (oreslang-common-source PR #225)
currently enumerates a closed set of modules. Reconcile that ledger in the
same integration train before declaring this new module part of its eight-file
source-pin guarantee. Do not silently change PR #225's pinned hashes.
