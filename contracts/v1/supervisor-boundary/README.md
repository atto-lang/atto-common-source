# Supervisor boundary machine v1

**Status: proposed runtime contract.** The table is model-checked. No backend is
generated from it or tested against it yet.

[`boundary-machine-v1.tsv`](boundary-machine-v1.tsv) defines what happens between
a supervisor and one child. It covers start, crash, stop, restart and in-place
upgrade. It is two hierarchical state machines that only exchange messages:

- **child**: one incarnation. `starting`, `live`, `stopping`, `failing`, `done`.
- **slot**: the supervisor's view of that child across restarts. `empty`,
  `present`, `restarting`, `stopped`, `escalated`.

This is the runtime's own lifecycle. It is not the guest `state machine` feature
(atto-spec `language/actor-behavioral-state-machine-v1.md`, PR #1023), and a guest
machine never sees these events.

## Reading the table

States are dot paths. A rule on a composite state applies to everything inside
it, and the innermost rule wins. So `live panic -> failing` is written once and
covers every serving and upgrading state, while `present.stopping failed`
overrides `present failed`: a child that crashes while being stopped is not
restarted.

| Column | Meaning |
|---|---|
| `target` | next state; `=` stays put; `never` asserts this cannot happen |
| `guard` | `budget`/`exhausted`: restarts left. `route_stale`: a promoted version is not installed and has not been refused |
| `emit` | notice to the supervisor, command to the child, or what happens to the mail |

An upgrade remembers whether a turn was running or suspended
(`live.upgrading.draining.turn` / `.suspended`), so a drain timeout returns to
exactly that state.

## What is checked

`tools/supervisor-boundary` explores every interleaving of the two machines and
their in-flight messages. The bounds are two restarts, three promotions among
three versions, two stop requests and one duplicated notice. In every reachable
state:

1. A replacement never starts while the old incarnation is still running.
2. Nothing starts after the supervisor was told to stop.
3. A child sends exactly one final notice, only after its owned work has settled,
   and nothing after it.
4. A finished child never runs again.
5. Code never switches while a turn is open.
6. A version promoted at any moment, including during an upgrade, ends up running
   unless the child refused that attempt.
7. The restart budget never goes negative.
8. A supervisor that has stopped or escalated has no running child.
9. The pair can always reach a finished state.

Every rule is exercised, and the tests break rules one at a time to show the
checker notices. They also show the machine is unsafe unless notices are fenced
by incarnation **and** sequence number.

```sh
cargo run --release --manifest-path tools/supervisor-boundary/Cargo.toml -- \
  contracts/v1/supervisor-boundary/boundary-machine-v1.tsv
```

## What a backend must supply

- **A refusal belongs to one attempt.** Promoting again, including promoting the same
  version, is a new attempt. That is how an operator retries after a drain timeout.
  A backend that pulls (each member reads the current route at its next dispatch, as
  .NET cohorts do) meets the same rule: only the latest route matters.
- **Promotion checks compatibility first.** A version with an incompatible supervisor
  contract must never be promoted. Otherwise a crash restart would install it,
  because a restart starts fresh on the promoted version even if the old incarnation
  refused it (for example, over a state migration).
- **Drain deadline policy** is the supervisor's choice (spec ch. 27 rule 12):
  `drain_cancel` cancels owned work and keeps draining, `drain_timeout` rolls back.
- **A late switch result** after stop or panic is discarded, with its staged heap.

`start_child` means: start the version promoted at that moment, as a new
incarnation, and discard commands meant for the old one. The model takes that as
given, so a backend must implement it.

## Related models

These own the detail inside or around this boundary, in atto-spec:
`formal/cbc21-upgrade-publication-v1.smt2` (heap ownership inside `switching`),
`formal/upgrade-mailbox-seam-v1.md` (queued mail and attempt identity),
`formal/actor-canary-sticky-drain-v1.md` (who gets promoted) and
`language/actor-failure-supervision-v1.md` (failure and restart rules).

## Not covered

- Queued mail whose type the new version no longer accepts, which must be rejected to
  its sender (spec ch. 27 rule 19).
- Automatic restart as such: Java and .NET cohorts leave it to the host, so this slot
  is a layer above them.
- One child per slot. `one_for_all`, `rest_for_one` and nested supervisors are
  later compositions of this machine.
- Every child is treated as `permanent` after a crash, and as finished after a
  normal stop. `transient` and `temporary` differ only in guards.
- A killed or hung child that never settles. The model assumes settling is
  always possible.
- State is lost on restart. Durable recovery is separate.
- Time, fairness, and whether a backend implements the table correctly.

## Decided

The owner chose, on 2026-12-27, that a group restart waits for old siblings to finish
before starting replacements, with a time limit. This matches "Cleanup and quiescence
precede any generation replacement" in `actor-failure-supervision-v1.md`.
