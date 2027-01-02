# Loan states of one owner

`decisions.tsv` lists what an owner allows for each mix of readers, a writer and a live value. Two implementations are tested against it, so the library and the reference checker cannot drift apart:

- `stdlib/core/borrow_admission.atto`, through its guest program, on every compiler that runs the guests.
- The [reference borrow checker](https://github.com/atto-lang/atto-borrow-checker.rs), which builds each state from real operations and compares its verdicts. It keeps a copy in `conformance/borrow-admission-v1/`. Change both files together.

| Column | Function in `borrow_admission` | Step in the reference checker |
| --- | --- | --- |
| `state` | `valid_state`: `reachable` is true, `refused` is false | Whether any order of steps reaches the state |
| `lend_read` | `may_read` | A new read loan |
| `lend_write` | `may_write` | A new write loan |
| `move`, `drop` | `quiescent_owner` | Move or drop the owner |
| `end_read` | `may_finish_read` | End a read loan |
| `end_write` | `may_finish_write` | End a write loan |

The functions answer from numbers that the caller supplies. They are building blocks for tools and runtime code, not a borrow checker: every compiler still does its own borrow checking in its own passes, and `true` grants no access.

The limit of 65,535 readers belongs to the library functions only. The guest checks it separately.
