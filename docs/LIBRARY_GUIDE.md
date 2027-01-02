# Using the library

This guide shows the parts of `core`, `alloc` and `std` that most programs need. Every example is
the start of a program in `tests/fixtures/library-programs`. Those programs run on the compilers,
and a test compares them with the text here. So you can copy an example as it is.

## Which part is in which layer

| Layer | Needs | Examples |
| --- | --- | --- |
| `atto.core` | nothing: no memory allocation and no operating system | sorting a part of an array, bit operations, hashes |
| `atto.alloc` | memory | deque, map, set, text builder, large and decimal numbers |
| `atto.std` | an operating system | time, files, network policies, logging |

Code for a device without an operating system can use `core`, and `alloc` when it has memory to give
out. You import one file of a layer and then call its functions through the module name.

## Collections

<!-- programs/guide_collections -->
```atto
import module deque from alloc.deque;
import module map from alloc.map;

// How often each number occurs.
fnc count_each(Array<int> numbers): map.IntMap {
  let mut map.IntMap counts = map.new_map(100);
  for (let int i = 0; i < numbers.size; set i <- i + 1) {
    val int number = numbers.get(i);
    val int before = counts.get_or(number, 0);
    counts.try_insert(number, before + 1).unwrap();
  }
  return take! counts;
}

// The largest sum of `width` numbers in a row.
fnc best_window(Array<int> numbers, int width): int {
  let mut deque.Deque recent = deque.new_deque(width);
  let int sum = 0;
  let int best = 0;
  for (let int i = 0; i < numbers.size; set i <- i + 1) {
    if recent.is_full() do set sum <- sum - recent.pop_front().unwrap_or(0); fi
    recent.push_back(numbers.get(i));
    set sum <- sum + numbers.get(i);
    if sum > best do set best <- sum; fi
  }
  return best;
}
```

- `new_map(100)` holds at most 100 keys, and `new_deque(width)` at most `width` values. Nothing grows
  without a limit. A full map answers `Err` and a full deque `false`, and both keep what they had.
- `try_insert` answers a `Result`. Handle it: `.unwrap()` stops the program when it is an `Err`. Use
  it only where the map cannot be full, or check `is_err()` first.
- `counts` is lent to `try_insert` while that call runs. So read `counts.get_or(...)` into its own
  `val` before the call, not between its parentheses.

For many objects of one class, see [Objects in columns](INVERTED_ARRAYS_GUIDE.md).

## Sorting and searching

<!-- programs/guide_sorting -->
```atto
import module slice from core.slice;
import module slice_edit from core.slice_edit;

// Puts the numbers in order and gives the one in the middle.
fnc median(mut Array<int> numbers): Option<int> {
  val int count = numbers.size;
  slice_edit.sort_int(borrow! numbers, 0, count);
  return slice.get_int(numbers, 0, count, count >>> 1);
}
```

- `slice_edit` changes an array in place, and `slice` only reads it. Both take a first place and a
  count, so they also work on a part of an array.
- A range outside of the array answers `false` or `None`. It never changes anything.
- `mut` in the parameter and `borrow!` in the call say that the function may change the array.

## Text

<!-- programs/guide_text -->
```atto
import module string_builder from alloc.string_builder;
import module text_convert from alloc.text_convert;

// Joins numbers to one line: 1, 2, 3.
fnc joined(Array<int> numbers): String {
  let mut string_builder.StringBuilder line = string_builder.builder(64);
  for (let int i = 0; i < numbers.size; set i <- i + 1) {
    if i > 0 do line.append(", "); fi
    line.append_int(numbers.get(i));
  }
  return line.to_string();
}

// The sum of two numbers that are written as text.
fnc add_text(String left, String right): Result<int, String> {
  val Result<int, String> a = text_convert.try_int_from_string(left);
  val Result<int, String> b = text_convert.try_int_from_string(right);
  if a.is_err() || b.is_err() do return Err("not a whole number"); fi
  return Ok(a.unwrap() + b.unwrap());
}
```

- Adding many pieces with `+` copies the text each time. The builder copies each piece once.
- Text from a user or a file can be wrong, so reading a number gives a `Result`.

## Money and other exact numbers

<!-- programs/guide_money -->
```atto
import module decimal from alloc.decimal;

// A price with tax, rounded to cents. None when one of the texts is not a number.
fnc with_tax(String price, String rate): Option<String> {
  val Result<decimal.Decimal, String> net = decimal.parse(price);
  val Result<decimal.Decimal, String> part = decimal.parse(rate);
  if net.is_err() || part.is_err() do return None; fi
  val decimal.Decimal amount = net.unwrap();
  val decimal.Decimal total = amount.add(amount.mul(part.unwrap()).unwrap()).unwrap();
  return Some(total.with_scale(2, decimal.Rounding.HalfUp).unwrap().to_text());
}
```

- A `float` cannot hold 0.10 exactly. A `Decimal` can, and it keeps its zeros: 1.50 stays 1.50.
- You choose how to round. `HalfUp` is common for prices, and `HalfEven` for long sums.
- `alloc/bigint` has whole numbers that do not fit into an `int`.

## A value that may be missing

<!-- programs/guide_options -->
```atto
fnc light_enough(int grams): Result<int, string> {
  if grams > 2000 do return Err("too heavy"); fi
  return Ok(grams);
}

// What a parcel costs to send, or why it cannot be sent.
fnc postage(Option<int> grams): Result<int, string> {
  return grams
    .ok_or("no weight")
    .and_then(light_enough)
    .map(|int g| -> g <= 500 ? 3 : 7);
}
```

- `map`, `and_then`, `ok_or` and the other methods are functions of `alloc/option_with` and
  `alloc/result_with`. They need no import.
- A method uses the value up. An `Option<int>` is copied, so its name stays usable. An `Option` that
  holds an object is moved, and using its name again is an error.

## Reading from anything

<!-- programs/guide_waiting_sources -->
```atto
import module async_io from std.async_io;

// The sum of everything that `source` gives. It does not know where that comes from.
susp fnc total(async_io.Readable<int> source): Result<int, int> {
  let int sum = 0;
  while true do
    match await source.read() over
      on Ok(item) -> {
        if item.is_none() do return Ok(sum); fi
        set sum <- sum + item.unwrap();
      }
      on Err(code) -> { return Err(code); }
    end
  done
}
```

- A class can be read from when it implements `Readable<T>`, and written to when it implements
  `Writable<T>`. The program next to this example has a class of its own.
- `ChannelSource` and `ChannelSink` do that for a channel. `async_io.copy` moves items from any source
  to any sink.
- `stream_io.from_readable` turns a source into a stream, which has `map`, `filter` and `for await`.
- `core/io` has the same contracts for code that never waits. A source there answers `would_block`.

## Time limits

<!-- programs/guide_time -->
```atto
import module time from std.time;

// How many tries fit before the deadline, when each one takes `step_ms`.
fnc tries_before(int limit_ms, int step_ms): int {
  let mut time.ManualClock clock = time.manual_clock(1, 0);
  val time.Deadline end_at = time.deadline_after(clock.now(), time.milliseconds(limit_ms).unwrap()).unwrap();
  let int tries = 0;
  while !end_at.expired(clock.now()).unwrap() do
    set tries <- tries + 1;
    clock.advance(time.milliseconds(step_ms).unwrap()).unwrap();
  done
  return tries;
}
```

- The clock is a value that you pass on. A test can move a `ManualClock` forward without waiting.
- `expired` gives a `Result`, because two times of different clocks cannot be compared.

## Checking your own code with random values

<!-- programs/guide_random_checks -->
```atto
import module property from core.property;

fnc absolute(int value): int { return value < 0 ? -value : value; }

fnc never_negative(int value): bool { return absolute(value) >= 0; }
fnc below_a_hundred(int value): bool { return value < 100; }
```

`failing_int` makes the numbers from a seed, so a run always tries the same ones. When a rule fails,
it looks for the simplest number that still breaks the rule. Use `failing_sample` and `between` when
a rule needs more than one value. The programs next to these examples do that for all collections.

## Which compiler can run what

Not every compiler can run every file yet. This prints the recorded results as a table:

```sh
cargo run --manifest-path tools/atto-guests/Cargo.toml -- table
```
