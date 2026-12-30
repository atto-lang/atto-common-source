# Static Debug Metadata Contract (`atto.debug.metadata.v1`)

## Purpose

`atto.debug.metadata.v1` defines the zero-runtime-overhead static sidecar table emitted by AttoLang compilers and `atto-borrow-checker.rs`, and consumed by `atto-debugger.rs`.

By separating **static compile-time ownership/reclamation knowledge** from **opt-in runtime probe sites**, release and production builds pay **0 bytes per heap object and 0 runtime cycles** to answer:

- Where an allocation originated and whether `copy!` / `copy!!` was executed or elided by the compiler (`copy_disposition`).
- Which compiler-generated drop site, arena bulk free, refcount zero, or managed runtime GC reclaims it (`reclamation`).
- Why mutation is rejected at a given program counter (`borrow_intervals`).

## Packaging

Compilers emit this JSON document either:

1. Embedded in a non-loaded binary section named `.atto_dbg_meta` (ELF / Mach-O / PE), or
2. As an adjacent sidecar file `<artifact>.atto.dbg.json`.

The `source_sha256` field binds the sidecar to the exact compiled artifact so `atto-debugger.rs` refuses mismatched metadata.

## Capability Separation

- **Core Semantic Tier (P0, all Tier-1 backends)**: Uses `atto.debug.metadata.v1` plus logical `allocation_id`, `actor_heap_id`, and `tenant_vm_id`. Managed runtimes (JVM, JS, .NET) report `reclamation.strategy = "managed_runtime_gc"` honestly.
- **Physical / Linear-Memory Tier (P1, capability-gated)**: Raw addresses, alignment, padding, and hex bytes are never part of this static table and are returned at runtime only when a native/Wasm-linear backend advertises `physical_raw_memory_read` and the session auth context permits it.

## Schema & Example

- Schema: [`debug-metadata-v1.schema.json`](./debug-metadata-v1.schema.json)
- Example: [`debug-metadata-v1.example.json`](./debug-metadata-v1.example.json)
