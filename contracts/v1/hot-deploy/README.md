# Atto hot deploy contract v1 (shared core / actor)

Status: **shared reference + one compiled-guest backend (LLVM)**. Other
backends must run the same vectors before claiming parity.

Same-process actor hot deploy, as specified in atto-spec
`architecture/actor-deployment-api-v1.md`, splits into a portable part
(this repository) and a per-backend runtime part (code loading, leases on
executable images, turn-boundary adoption).

| Layer | Module | Owns |
| --- | --- | --- |
| core | `stdlib/core/deploy_route.atto` | keyed bucket (`deploy_bucket_v1`), basis-point routing rule, epoch CAS, non-wrapping generations, code-ABI compatibility (state schema, DATA protocol, parent CONTROL contract, field count) |
| core | `stdlib/core/canary_control.atto` | automatic canary decisions, in one process or several, and message admission |
| core | `stdlib/core/deploy_receipt.atto` | operation IDs: run once, replay, conflict, expiry |
| core | `stdlib/core/deploy_upgrade.atto` | may this image replace that one: seam, heap layout, derived or written migration, way back, when to switch, which sends to admit meanwhile |
| actor | `stdlib/actor/code_lease.atto` | `CodeImageLedger`: leases + cohort references per loaded image; retirement only at zero, never resurrected |
| actor | `stdlib/actor/deployment.atto` | `CohortRouting`: stage / set_traffic / promote / abort decisions and the restart routing rule |

## Routing

`bucket(salt, key) = splitmix64(key XOR salt) mod 10000`; a key runs the
candidate iff `bucket < candidate_bps` (100 bps = 1%). Stateful canaries
select keys (actors), not individual messages, so 1% of keys need not be 1%
of requests. `bucket-vectors-v1.txt` is normative: every backend runtime and
every compiled `deploy_route.atto` guest must reproduce it exactly.

### Which actors move together

By default an actor's key is its own address, so each actor is chosen by itself.
An operator can name one argument of the actor's constructor instead, such as a
customer, when the version is staged. Actors with equal values then always run
the same version during a canary.

- **The value is the one from the first start.** A restart and an upgrade keep
  it. State would not do: it changes, and a key must not.
- **`int`:** the key is the value itself, as 64 bits in two's complement
  (`deploy_int_key_hi`, `deploy_int_key_lo`).
- **`String`:** the key is the first 8 bytes of the SHA-256 of its UTF-8 bytes,
  most significant first. Nothing is normalized. No other type can be a key.
- **Same salt, same customers.** If the salt comes from the version, every
  process chooses the same customers. So do all actor types in that version, if
  each is given the same share and the same kind of key.
- **No arguments yet:** an actor whose mailbox is open but which has not started
  runs the candidate only at 10000. It is placed by its key when it starts.
- A share is a share of customers, not of actors or messages. One customer with
  many actors moves all of them at once.

`key-vectors-v1.txt` is normative for the keys. How the operator names the
argument belongs to each host; the language needs no new syntax for it.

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

`stdlib/core/deploy_upgrade.atto` holds these rules, and
`upgrade-vectors-v1.txt` is normative for it. A candidate must have the same
DATA protocol and parent CONTROL contract. If its state schema, field count or
slot capacity differs, its state comes from the first of these that exists:

1. the candidate's `upgrade from` block for the running schema;
2. the running image's `downgrade to` block for the candidate's schema;
3. a **derived migration** (atto-spec #662 §3, #684).

Otherwise it is refused. In a derived migration:

- a field with the same name and type is carried;
- a newly added field takes its compile-time constant initializer;
- a removed or renamed field (renames are never inferred from spelling), a
  retyped field, a new field without a constant initializer, and any change
  to a field's linear/resource classification are refused (INCOMPATIBLE).
  Linear or resource fields are never defaulted.

The migration runs on the actor's own lane between turns, into a fresh heap
of the same incarnation, and is published together with the new code (the
per-actor commit point of atto-spec #680). Failure keeps the old heap and
route, and the actor then takes only code for the schema it kept.
Without a written block that leads back, the candidate is **promote-all or
abort-before-routing**: `set_traffic` with partial traffic, or reducing
traffic once members migrated, returns `9 ROLLBACK_UNAVAILABLE` (#662 §5).
`CohortRouting.stage_migrating` models this case only; it has no input yet for
a candidate that can go back.

## Waiting for the old code

Chapter 27 of atto-spec, rules 10 to 13 and 19, and the owner decision of
2026-12-31. `upgrade-wait-vectors-v1.txt` is normative for `upgrade_wait` and
`upgrade_send`, and `upgrade-cleanup-vectors-v1.txt` for `upgrade_cleanup`.

`upgrade_wait` decides when an upgrade may switch. Invocations that are running
or suspended finish on the old code, and so does mail that was accepted before
the upgrade and that the candidate cannot read, in mailbox order up to the last
such message. Accepted means that `send` returned Ok, even if the sender's turn
has not ended and the message is not in the mailbox yet. One time limit covers
both. When it runs out, the supervisor's policy decides:

- **roll back:** the actor stays on the old version and keeps all of its mail;
- **cancel:** the invocations are cancelled, and the old code handles no more mail.
  `upgrade_cleanup` decides what follows.

The cancelled invocations run their cleanup on the old code, and that gets the
same time once more, counted from the cancel. So an upgrade waits at most twice
its time limit, under either policy. Nothing is cancelled a second time.

- When they have ended, the actor switches. Old mail that is left is then a
  counted, reported loss. Mail that the candidate can read is kept.
- If the time runs out first, the actor stays on the old version after all and
  keeps all of its mail. What was cancelled stays cancelled. The mail is also
  kept if the migration fails (owner decision of 2027-01-01).

`upgrade_send` decides about a message that is sent during the wait. It is
admitted only if both versions can read it. `CLOSED` means that the candidate
cannot read it; `FULL` means that only the candidate can, so the sender may try
again. The host finds out which version can read a message. For an enum, a
variant with the same name and payload is the same, wherever it stands.
A request also promises the type of its answer: if only that type changed, the
candidate cannot read the request.

`upgrade_mail` is `upgrade_wait` for mail alone under roll back. Hosts that
require the same DATA protocol have no old mail and refuse no send for this
reason.

## Back to the state from before an upgrade

Chapter 27 of atto-spec, rules 21 to 24. Until the new code has proven itself, an
actor keeps the state that it had before, in the memory of the process. An
ordinary rollback carries the present state back. The operator may ask for the
kept state instead and say how many changes each actor may lose.
`upgrade_restore` decides what one actor gets, and
`upgrade-restore-vectors-v1.txt` is normative for it.

- All actors of the type go back to the stable code, or none does: one that may
  not go back, or that is changing its code and cannot be redirected, refuses the whole
  request.
- An actor without a kept state, such as one that started on the candidate, goes
  back with its present state if there is a way.
- It also works after an ordinary rollback and after the candidate was dropped, as
  long as the state is kept.
- The stable version stays the stable version.
- Hosts that keep no such state, as for saved actors and tenants, refuse the request
  with `INVALID_ARGUMENT`. A process says in its inventory that it knows it
  (`restore 1`), and a tool does not send it to one that does not.

```text
restore COHORT NAMESPACE SEQUENCE EPOCH CHANGES        (fields separated by tabs)
```

The receipt has `restored` and `carried`, the number of actors with the results
EXACT and CARRY. `CHANGES` is part of the request that a receipt compares.

## Automatic canary control

`stdlib/core/canary_control.atto` decides; the backend gathers evidence and
applies the decision. `canary-vectors-v1.txt` is normative for `canary_decide`.

- **Attribution:** a turn counts for the image that ran it, not for the image
  currently routed. Backends differ in when a route is adopted (at the next
  message, or eagerly when idle), so a turn finished by the old image after a
  routing change is neither a candidate sample nor a candidate failure.
- **Failures:** a failed or crashed turn (even with no reply), a refused
  adoption, a failed host health check, and any restart of a candidate member
  while a rollout runs. Failures accumulate over the whole rollout; samples
  are counted per step.
- **Already dead when routed:** an actor that had stopped before it was routed
  to the candidate never received that image. Its earlier turns, its crash and
  the restart that replaces it are neither samples nor failures. Its
  replacement counts normally.
- **Image unknown:** if a live actor was routed and then lost, and the backend
  can no longer tell which image ran last, it may count one failure at once
  instead of at the restart. It is never counted twice.
- **Rollback must survive a crash:** a stopped member cannot adopt a route.
  Reassign it without publishing, so its restart uses the stable image, and
  never let it block the other members' rollback. If a rollback fails partway,
  members already moved to stable stay there and the rollback is retried.
- **No way back:** a schema-changing candidate cannot roll back (9). Its only
  step is 10000, and on ROLLBACK the controller fences it and reports HALTED
  for an operator.
- **Admission:** eligibility is rechecked for each message sent through the
  cohort. A member on a fenced candidate, or with a failure of its own, gets
  `10 NO_ELIGIBLE_ROUTE`; the message is never silently sent elsewhere.
  Messages already accepted are not recalled.

## One canary in several processes

A controller can move the canaries of several processes together. Each process
starts a **held** canary with the same steps. `canary_held_decide` is applied
to what `canary_decide` says, and `canary-held-vectors-v1.txt` is normative
for it.

- A step that has passed does not advance. The process reports that it waits,
  and the controller releases it when every process waits.
- A release names the routing epoch of the step. Every step has its own, so a
  late release cannot move a later step (3 `STALE_EPOCH`). A step that does
  not wait cannot be released (4 `BUSY`).
- Failures count while the canary waits, and after the release until the step
  advances.
- **Without a controller the candidate goes back.** The deadline of the step
  also ends the wait. No separate lease or heartbeat is needed.
- **Release and deadline:** both are decided in the process, one after the
  other. A release that came first advances the step even if the deadline
  passes before the next check. After the rollback a release is refused, and
  its receipt says so.
- The last step can still end differently in two processes: one promotes, and
  the other fails before its release arrives. The controller must report that.
  Sending the same operation again repeats its receipt and starts nothing.

## Operation receipts

A controller that loses the reply to a deployment request can send it again.
`stdlib/core/deploy_receipt.atto` decides what happens, and
`receipt-vectors-v1.txt` is normative for it.

- The runtime issues each operation ID: a namespace unique to the runtime
  instance, and a sequence number that only goes up.
- The same ID with the same request returns the first receipt and changes
  nothing. With a different request it returns 11.
- A refusal is recorded too, so a retry gets the same refusal. To try again
  after fixing the cause, get a new ID.
- Receipts live in a fixed table. After eviction the highest sequence run
  still blocks the ID (12), so it can never run twice.
- An ID from another instance, for example before a process restart, returns
  13. Its outcome is unknown: inspect the current state, do not resend blindly.
- One receipt survives a restart if the process keeps promoted versions: that of
  the promotion it starts from. The record of the version names the operation,
  `operation NAMESPACE:SEQUENCE KIND EPOCH` between tabs, where the kind is
  `promote` or `canary-start`. Both are written in one step, so the receipt is
  there exactly if the promotion is. `receipt` answers for it with
  `before_restart 1`. The same `promote` sent again gets this answer and runs
  nothing, another request under the ID returns 11, and a canary sent again
  returns 13, because the record does not hold its steps.
- Checking the ID, running the operation and recording the receipt happen
  under one lock.

## Signed images

The SHA-256 of an image shows that a process loaded the intended bytes. A
signature also shows that someone with a deploy key wanted them there. This is
the signature that atto-spec `architecture/actor-deployment-api-v1.md` asks for.
`image-signature-vectors-v1.txt` is normative for which signatures are valid.

- **Signed text:** UTF-8, with a tab between name and value and a newline after
  each of the three lines. The cohort is the name that the operator deploys to,
  so a signature for one actor type does not fit another.

  ```text
  atto-actor-image/1
  sha256	DIGEST
  cohort	COHORT
  ```

- **Algorithm:** ECDSA on P-256 with SHA-256. Java, .NET and the usual key
  services have it. Keys and signatures are written as lower-case hex: a public
  key is `04`, x and y (130 digits), a signature is r and s (128 digits).
- **Trusted keys:** the host gives the process a file with one key per line,
  `p256 KEY NAME`. The name is for people. Empty lines and lines that start with
  `#` are ignored. Any other line, a point that is not on the curve, a file
  without a key, or one that its group or others can write stops the start of the
  program. A process takes at least 16 keys. It must not run without the check.
- **The rule:** with trusted keys, `stage` needs a signature by one of them.
  Otherwise the answer is 1 `INVALID_ARTIFACT`, before any code of the image is
  loaded. Without trusted keys the process checks only the digest, as before.
- **Only `stage` needs a key:** whoever may connect can still move traffic,
  promote, abort and roll back what was staged.
- **Never ignored:** a process without trusted keys, or one that cannot check
  signatures for this cohort, refuses a request that carries one (7
  `INVALID_ARGUMENT`). Otherwise an operator could believe that it was checked.
  The inventory says for each cohort how many keys apply (`trusted_keys`), so a controller knows
  before it sends anything.
- **Before the operation ID:** the signature is checked first. A refusal for it is
  not recorded, and the ID can be used again. The signature is not part of the
  request that a receipt compares, because it says who allowed the change and
  not what the change is.
- **Every way in:** the rule holds for each path by which an operator can load an
  image. A path that cannot carry a signature is closed while keys are trusted.
- **After a restart:** a store keeps the signature in the record of the promoted
  image, as the line `signature<TAB>HEX` before `end`. With trusted keys the next
  process checks it again, and runs its built-in version if it is missing or not
  valid. So a key that is no longer trusted takes its versions with it. A record
  of an image without a signature looks as before.
- **Two keys during a change:** trust the old and the new key, sign with the new
  one, then remove the old one at the next release.

What it stops, and what it does not:

- **An image that was replaced on its way**, together with its digest: in a build
  system, a file store or a script. This is the main case.
- **Someone who may connect but has no key.** This holds only if they can change
  neither the file with the keys nor how the program is started, for example
  because both belong to another user. Whoever can trace the process, or start
  it in another way, does not need the endpoint.
- **Not an old image.** One that was signed once stays valid while its key is
  trusted, also if a later version fixed a fault in it. There is no date.

## The code of each actor type

`atto deploy changed` and `plan` compare the code that a process runs with the code
of a source file, and name the actor types that differ. For this a compiler prints
one SHA-256 for each actor type and one for the code outside the actors
(`print-actor-code-v1`), and a running process gives the same values in its
`inspect` reply.

- **What a value covers** is all code that an actor of this type can run: its own, and
  that of the functions, methods and classes it uses. Comments, other names for
  functions and code that it does not use do not count. Another actor type counts by
  its name only, because it is deployed on its own.
- **When in doubt, changed.** A value that changes without need deploys something
  twice. A value that stays the same although the code changed leaves old code
  running, so that is always a fault.
- **Only for one compiler.** Two compilers, or two versions of one, give different
  values for the same source. They must agree on which types an edit changes.
- **Who depends on whom:** the lines `takes TYPE MESSAGE`, `sends FROM TO MESSAGE` and
  `starts FROM TO` follow, with tabs between the parts. `-` is the code outside the
  actors. They are the same for every compiler.

`actor-code-vectors-v1.txt` is normative: edits of `actor-code-program-v1.atto`, and for
each the types whose value must change or may change. Every compiler has limits of its
own on top, for example for programs with several files, and tests them itself.

## Status codes (shared by every backend's native ABI)

`0 OK, 1 INVALID_ARTIFACT, 2 INCOMPATIBLE, 3 STALE_EPOCH, 4 BUSY,
5 NO_CANDIDATE, 6 BAD_MEMBER, 7 INVALID_ARGUMENT, 8 RESOURCE_LIMIT,
9 ROLLBACK_UNAVAILABLE, 10 NO_ELIGIBLE_ROUTE, 11 OPERATION_CONFLICT,
12 RECEIPT_EXPIRED, 13 OUTCOME_UNKNOWN`

## Evidence

- Host: `tests/hot-deploy-route.test.mjs` (independent BigInt derivation of
  the vectors; host restatement of the std state machine).
- Compiled guest, LLVM: atto-source.llvm
  `scripts/test-atto-actor-hot-deploy-v1.sh` compiles `deploy_route.atto`
  with the LLVM backend and runs it against these vectors when
  `ATTO_COMMON_SOURCE` points at this repository, next to the native
  same-process deploy end-to-end test.
- Host: `tests/deploy-image-signature.test.mjs` checks the signature vectors with
  Node and with its own curve arithmetic.
- Runtimes: atto-source.llvm (#2908, also used by atto-source.cranelift),
  atto-source.net (#1481) and atto-source.java (#4321) check the same signature
  vectors, and their deploy tests cover refusals and restarts with other keys.
- Any compiler: `ATTO_ACTOR_CODE="COMMAND print-actor-code-v1" node --test
  tests/actor-code-vectors.test.mjs` runs every edit in `actor-code-vectors-v1.txt`
  through it. atto-source.net and atto-source.cranelift pass all of them.
- Host: `tests/deploy-upgrade.test.mjs` compares the field rules with a model of
  whole schemas, and the wait, cleanup and send rules with a simulation of whole
  upgrades, and the restore rule with the lives of single actors.
- Compiled guest, LLVM: atto-source.llvm
  `scripts/test-atto-stdlib-deploy-upgrade-v1.sh` compiles `deploy_upgrade.atto`
  and compares it with that backend's runtime for actors with int state.
- Running actors, LLVM: atto-source.llvm
  `tests/general_actor_upgrade_rules_v1.mjs` compiles `upgrade_wait` and
  `upgrade_send`, and compares them with what its live general actors do
  while an upgrade waits. No backend's test reads
  `upgrade-cleanup-vectors-v1.txt` or `upgrade-restore-vectors-v1.txt` yet.
- No backend calls `deploy_upgrade.atto` at run time. Each still has its own
  copy of these rules.
- `alloc` / `std` modules are structurally admitted only (NOT_EXECUTED);
  the LLVM scalar subset does not yet compile class methods.
