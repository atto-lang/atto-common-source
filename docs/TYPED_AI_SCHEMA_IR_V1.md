# Typed AI schema IR — v1

Build-time descriptors for `std.ai.schema`, implemented as the Rust crate
`tools/typed-ai-schema-ir` (`atto-typed-ai-schema-ir`). This is the single
source of truth for descriptor shape and identity; Forge, the Rust
reference decoder (`atto-source.rs/crates/typed-ai`), JS and Java consume
descriptors produced here and are checked against the same digest.

## Descriptor

A descriptor is an ordered list of scalar fields plus the budget limits
that govern decoding:

- Field names: lowercase snake_case, 1–64 bytes, starting with a
  lowercase letter. Duplicates are rejected.
- Kinds (v1 only): `integer`, `boolean`, `string`. Anything else is
  rejected at build time, never at decode time.
- Reference limits: 32 fields, 64-byte names, 1 KiB strings, 16 KiB
  input, 8 KiB prompt, 128 chunks, 8 attempts, 60 s deadline. These
  match the spec, JS host and Forge decoder. Production profiles may be
  stricter; a zero budget is always rejected.
- An invalid schema has no descriptor: construction fails closed.

## Identity

`Descriptor::digest_hex()` is FNV-1a 64 over a canonical text encoding
(IR id, version, each field as `len:name=kind-discriminant` in declared
order, then the eight limits). Field order is significant — it is the
decode order. The golden vector for
`age:integer, name:string, active:boolean` with reference limits is
`d5bca124da619f88`.

`Descriptor::to_canonical_json()` emits deterministic JSON (fixed key
order, no whitespace). `Descriptor::from_canonical_json()` parses it
strictly — duplicate keys, extra keys, non-integer numbers, trailing
data and digest mismatches are all rejected — so a descriptor that
round-trips is byte-identical in meaning.

## Assurance

`Assurance` orders `Predicted < Validated < Verified < Proven`.
Only `Predicted` and `Validated` are constructible in v1; `Verified`
and `Proven` require independent evidence and have no constructor.
A `Validated<T, P>` value is bound by an `EvidenceBinding` (predicate
id plus the schema digest it was checked against).

## Status

Implemented and tested in Rust (`cargo test` in
`tools/typed-ai-schema-ir`, debug and release, clippy `-D warnings`
clean). Descriptor generation from Atto types (parser/checker) and
backend consumption are follow-ups; no Python is used anywhere in
this crate.
