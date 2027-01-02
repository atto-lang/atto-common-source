# Wait on several channels with select

A short guide for people who write Atto. `select` waits on several channels at
once and continues with the one that is ready.

This page explains, it does not define. The rules are in
[portable select arms v1](https://github.com/atto-lang/atto-spec/blob/main/language/select-arms-portable-v1.md).
Every program here is complete, and CI runs each one and checks its result.

Select arms are experimental. You turn them on with a flag, `--select-arms-v1`,
and they work in [small closed programs](#what-does-not-work-yet) for now.

## A first select

```atto
pub susp fnc main(): int {
  val Channel<int> orders = Channel.new<int>(4);
  val Channel<int> refunds = Channel.new<int>(4);
  refunds << 5;
  const int change = await select<int> {
    case orders >> val amount -> amount;
    case refunds >> val amount -> -amount;
  };
  return change;
}
```

Returns `-5`.

- `Channel.new<int>(4)` makes a channel that can hold four values. `<<` writes to it.
- Each line in the `select` is an **arm**: a channel to read, a name for the value,
  and after `->` what to do with it.
- Only `refunds` holds a value, so its arm wins. The other arm reads nothing.
- If several arms are ready, the first one in the list wins.

Run it with one of the compilers:

```sh
orescranelift --select-arms-v1 run main.atto
oresforge --select-arms-v1 run main.atto
```

## case, when, upon and ready are the same

All four words start an arm, and they mean the same thing: the arm wins when its
channel is ready. Use the one that reads best. `once` also limits the arm to
[one win](#win-only-once-or-a-few-times).

## Start now, wait later

`select` starts the wait and gives you a `Future`. `await` gets the answer. You can
do other work in between.

```atto
pub susp fnc main(): int {
  val Channel<int> cache = Channel.new<int>(1);
  val Channel<int> database = Channel.new<int>(1);
  const Future<int> answer = select<int> {
    case cache >> val n -> n;
    case database >> val n -> n;
  };
  database << 7;
  cache << 8;
  return await answer;
}
```

Returns `7`.

The winner is decided by the first write that makes an arm ready, not at the
`await`. The `database` write came first, so `8` stays in `cache`.

Await every `Future` once. The compiler refuses a program that forgets one.

## Do not wait at all

A `default` arm wins at once when nothing is ready:

```atto
pub susp fnc main(): int {
  val Channel<int> messages = Channel.new<int>(4);
  const int next = await select<int> {
    case messages >> val n -> n;
    default: -> 0;
  };
  return next;
}
```

Returns `0`.

## Wait for more than one channel

Put several reads in parentheses and say how many you need:

| You write | The arm wins when | It takes |
|---|---|---|
| `when<all>(a, b, c)` | All are ready | All of them |
| `when<any>(a, b, c)` | At least one is ready | One, the first in the list |
| `when<quorum=2>(a, b, c)` | At least two are ready | Two, the first in the list |

This works with every arm word, not only `when`.

### All of them

```atto
pub susp fnc main(): int {
  val Channel<int> amounts = Channel.new<int>(4);
  val Channel<bool> approvals = Channel.new<bool>(4);
  const Future<int> payment = select<int> {
    when<all>(amounts >> val amount, approvals >> val approved) ->
      if approved then amount else 0 fi;
  };
  amounts << 40;
  approvals << true;
  return await payment;
}
```

Returns `40`.

The arm takes both values together or none. While it waits it holds nothing back, so
another select can still read `amounts`.

### Some of them

With `any` or `quorum`, some names have no value. Ask with `selected(name)` before
you use one:

```atto
pub susp fnc main(): int {
  val Channel<int> north = Channel.new<int>(1);
  val Channel<int> south = Channel.new<int>(1);
  south << 12;
  const int reading = await select<int> {
    when<any>(north >> val n, south >> val s) -> {
      if selected(n) do ^ n fi;
      if selected(s) do ^ s fi;
      ^ 0;
    };
  };
  return reading;
}
```

Returns `12`.

A body in braces gives its value with `^ value`. You can leave out the last `;` before
`else`, `fi` or `}`. Without the `selected` check the
compiler refuses the program, so you cannot read a value that is not there.

## Select in a loop

This is the usual shape of a worker: handle jobs until something says stop.

```atto
pub susp fnc main(): int {
  val Channel<int> jobs = Channel.new<int>(4);
  val Channel<bool> stop = Channel.new<bool>(1);
  jobs << 20;
  jobs << 22;
  stop << true;
  let total = 0;
  loop {
    const int job = await select<int> first {
      case jobs >> val n -> n;
      upon stop >> _ -> -1;
    };
    if job == -1 do break fi;
    set total += job;
  }
  return total;
}
```

Returns `42`.

- `_` reads a value that you do not need.
- `select first` always tries the arms from the top, so both jobs are done before `stop`.
- `while condition { }` and `for i in 0..3 { }` work too.

### Whose turn is it

A plain `select` in a loop takes turns. After an arm wins, the next round starts with
the arm below it, so a busy channel cannot block the others:

```atto
pub susp fnc main(): int {
  val Channel<int> a = Channel.new<int>(4);
  val Channel<int> b = Channel.new<int>(4);
  a << 1;
  a << 1;
  b << 2;
  b << 2;
  let seen = 0;
  for i in 0..4 {
    const int n = await select<int> {
      case a >> val n -> n;
      case b >> val n -> n;
    };
    set seen <- seen * 10 + n;
  }
  return seen;
}
```

Returns `1212`.

With `select<int> first` the same program returns `1122`. Use `first` when the order of
the arms is a priority, and the plain form otherwise.

### Win only once, or a few times

`once` lets an arm win one time in a loop. `once<count=3>` and `case<limit=3>` allow three.

```atto
pub susp fnc main(): int {
  val Channel<int> bonus = Channel.new<int>(4);
  val Channel<int> sales = Channel.new<int>(4);
  bonus << 100;
  bonus << 100;
  sales << 1;
  sales << 2;
  let total = 0;
  for round in 0..3 {
    set total += await select<int> {
      once bonus >> val n -> n;
      case sales >> val n -> n;
    };
  }
  return total;
}
```

Returns `103`.

The second `100` stays in `bonus`, because that arm has had its one win.

The count is for one run of the nearest loop. If that loop is inside another loop, it
starts again each time the inner loop starts.

### Switch an arm off

A guard decides whether an arm takes part. This worker starts a job only while fewer
than two are open:

```atto
pub susp fnc main(): int {
  val Channel<int> jobs = Channel.new<int>(4);
  val Channel<int> finished = Channel.new<int>(4);
  jobs << 1;
  jobs << 2;
  jobs << 3;
  finished << 1;
  let open = 0;
  for i in 0..4 {
    set open += await select<int> first {
      case<guard=open < 2> jobs >> _ -> 1;
      case finished >> _ -> -1;
    };
  }
  return open;
}
```

Returns `2`.

Two jobs start. Then the first arm is off, so the worker takes `finished`, and after
that the third job can start.

- An arm that is off reads nothing and does not use up its limit.
- The guard is read once, when the `select` starts. It cannot use the value that the
  arm receives.
- Put a comparison with `>` in parentheses: `case<guard=(open > 0)>`. A bare `>` ends
  the guard.
- Combine it with other settings by a comma: `when<all, guard=ready_to_pay>(a, b)`.

## What the compiler tells you

Every winner is worked out while compiling. A wait that can never end is therefore
an error, not a program that hangs:

```atto
pub susp fnc main(): int {
  val Channel<int> orders = Channel.new<int>(1);
  return await select<int> { case orders >> val n -> n; };
}
```

Refused:

```text
E_SELECT_ARMS_NEVER_READY: no arm of this select can ever commit at 3:10
```

All messages start with `E_SELECT_ARMS_`, and all compilers give the same text.

| Message | What to do |
|---|---|
| `NEVER_READY` | Write to one of the channels, or add a `default` arm |
| `WOULD_BLOCK` | The channel is full and nothing reads it. Make it larger, or read first |
| `UNPROVEN` | Check `selected(name)` before you use the value |
| `UNUSED_FUTURE` | Await the select |
| `EXHAUSTED` | Every arm is switched off or has reached its limit. Leave the loop earlier, raise a limit or add a `default` arm |
| `GROUP` | List at least two different channels, and a quorum no larger than the list |
| `POLICY` | Correct the words between `<` and `>` after the arm word |
| `LIMIT` | The program is too large. Loops may run 256 statements in total |
| `UNSUPPORTED` | Valid Atto, but it does not work with select arms yet |
| `SYNTAX`, `TYPE`, `SCOPE` | Correct the program at the given line and column |

## What does not work yet

The compiler must be able to work out everything in advance. So a program is one
`main` with its own channels of `int` or `bool`, and nothing else may write to them.
Refused for now:

- servers that run forever, actors, and other tasks that write
- arms that write, arms that `await`, and timeouts
- guards that look at the value an arm receives
- `rl` (rate limit) and `cooldown` inside a loop, because they depend on real time
- `return` inside a loop, and a write inside an `if`
- channels without a capacity

## Where it works

On 2027-01-01, every compiler gives the same answers and the same messages:

| Compiler | Command |
|---|---|
| atto-source.cranelift | `orescranelift --select-arms-v1 run main.atto` |
| atto-source.forge | `oresforge --select-arms-v1 run main.atto` |
| atto-source.java, atto-source.graal | The launcher with `--select-arms-v1 run main.atto` |
| atto-source.c | `attoc-c --select-arms-v1 main.atto -o main.c` |
| atto-source.js | `node bin/oreslang-jsc.mjs --select-arms-v1 main.atto` |
| atto-source.llvm | `atto-llvm main.atto -o main.ll --emit-llvm --select-arms-v1` |
| atto-source.net | `atto-cil --select-arms-v1 main.atto main.dll` |
| atto-source.mini | `atto-mini --select-arms-v1 emit-object < main.atto > main.o` |
| atto-source.rs | `attoc --select-arms-v1 main.atto > main.wasm` |
| atto-source.rust | `attoc-rust --select-arms-v1 compile main.atto -o main`, which makes a Linux x86-64 program |

The commands with `run` print the value that `main` returns. The others write a
program that you build or load yourself.
