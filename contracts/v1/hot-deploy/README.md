# Atto hot deploy contract v1 (shared core / alloc / std)

Status: **shared reference + one compiled-guest backend (LLVM)**. Other
backends must run the same vectors before claiming parity.

Same-process actor hot deploy, as specified in atto-spec
`architecture/actor-deployment-api-v1.md`, splits into a portable part
(this repository) and a per-backend runtime part (code loading, leases on
executable images, turn-boundary adoption).

| Layer | Module | Owns |
| --- | --- | --- |
| core | `stdlib/core/deploy_route.atto` | keyed bucket (`deploy_bucket_v1`), basis-point routing rule, epoch CAS, non-wrapping generations, code-ABI compatibility (state schema, DATA protocol, parent CONTROL contract, field count) |
| alloc | `stdlib/alloc/code_lease.atto` | `CodeImageLedger`: leases + cohort references per loaded image; retirement only at zero, never resurrected |
| std | `stdlib/std/deployment.atto` | `CohortRouting`: stage / set_traffic / promote / abort decisions and the restart routing rule |

## Routing

`bucket(salt, key) = splitmix64(key XOR salt) mod 10000`; a key runs the
candidate iff `bucket < candidate_bps` (100 bps = 1%). Stateful canaries
select keys (actors), not individual messages, so 1% of keys need not be 1%
of requests. `bucket-vectors-v1.txt` is normative: every backend runtime and
every compiled `deploy_route.atto` guest must reproduce it exactly.

## Supervisor / actor seam

A code swap keeps the incarnation (ID, mailbox, heap, parent link), so the
parent supervisor has nothing to reconnect and its lifecycle notices still
name the same child across v1 -> v2 -> v1. A **restart** creates a new
incarnation, and it must be spawned from the image currently routed for its
key (`CohortRouting.restart_image`): the candidate while the key is in the
canary, the stable image otherwise and after rollback. The descriptor's
parent CONTROL contract identity is part of compatibility, so a candidate
that would break the seam is refused at staging.

## State schema changes

A candidate with a different state schema (same DATA protocol and parent
CONTROL contract) may stage only with a **derived migration** (atto-spec
#662 §3, #684):

- a field with the same name and type is carried;
- a newly added field takes its compile-time constant initializer;
- a removed or renamed field (renames are never inferred from spelling), a
  retyped field, a new field without a constant initializer, and any change
  to a field's linear/resource classification are refused (INCOMPATIBLE).
  Linear or resource fields are never defaulted.

The migration runs on the actor's own lane between turns, into a fresh heap
of the same incarnation, and is published together with the new code (the
per-actor commit point of atto-spec #680). Failure keeps the old heap and
route. With no reverse migrator the candidate is **promote-all or
abort-before-routing**: `set_traffic` with partial traffic, or reducing
traffic once members migrated, returns `9 ROLLBACK_UNAVAILABLE` (#662 §5).
`CohortRouting.stage_migrating` models this.

## Status codes (shared by every backend's native ABI)

`0 OK, 1 INVALID_ARTIFACT, 2 INCOMPATIBLE, 3 STALE_EPOCH, 4 BUSY,
5 NO_CANDIDATE, 6 BAD_MEMBER, 7 INVALID_ARGUMENT, 8 RESOURCE_LIMIT,
9 ROLLBACK_UNAVAILABLE`

## Evidence

- Host: `tests/hot-deploy-route.test.mjs` (independent BigInt derivation of
  the vectors; host restatement of the std state machine).
- Compiled guest, LLVM: atto-source.llvm
  `scripts/test-atto-actor-hot-deploy-v1.sh` compiles `deploy_route.atto`
  with the LLVM backend and runs it against these vectors when
  `ATTO_COMMON_SOURCE` points at this repository, next to the native
  same-process deploy end-to-end test.
- `alloc` / `std` modules are structurally admitted only (NOT_EXECUTED);
  the LLVM scalar subset does not yet compile class methods.
