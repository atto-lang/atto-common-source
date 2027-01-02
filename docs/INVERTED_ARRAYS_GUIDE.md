# Objects in columns: `InvertedArray<T>`

You write classes with fields and methods, as in any object-oriented program. The compiler stores
them as one array per field. A loop that reads one field then reads only that field from memory.

Every example is a program, or the start of one, in `tests/fixtures/library-programs`. Those programs
run on the compilers, and a test compares them with the text here.

## When it helps

| Use `InvertedArray<T>` for | Use `Array<T>` for |
| --- | --- |
| many objects of one class | a few objects |
| loops that read or change some of the fields | code that takes whole objects out and passes them on |
| particles, orders, log lines, table rows | objects that other objects keep |

Adding up one of four fields of 1,000 objects took a fifth to two fifths of the time of an ordinary
array, depending on the compiler and the machine. Measure your own program: `atto-guests bench` has both
versions, `read_one_field` and `read_one_field_inverted`.

## A class and its rows

<!-- programs/guide_rows -->
```atto
define pub inverted class Particle as
  pub let double x;
  pub let double speed;
  pub let String name;

  pub constructor(double x, double speed, String name) {
    self.x = x;
    self.speed = speed;
    self.name = name;
  }

  pub move_on(double seconds): void { self.x = self.x + self.speed * seconds; }
  pub is_past(double line): bool { return self.x > line; }
end

// Moves every particle, and counts those that passed the line.
fnc step(mut InvertedArray<Particle> particles, double seconds, double line): int {
  for (borrow! mut p of particles) { p.move_on(seconds); }
  let int past = 0;
  for (const p of particles) { if p.is_past(line) do set past <- past + 1; fi }
  return past;
}
```

- `define inverted class` says that the objects may live in columns. Fields, the constructor and
  methods look as in any class. `define inverted struct` does the same for a struct.
- `particles.push(new Particle(...))` adds a row. No object stays behind.
- `for (borrow! mut p of particles)` lends one row after the other to be changed. Without
  `borrow! mut` the loop only reads.
- `particles[i].x` reads or changes one field. A wrong index fails.

## Copies, and the order of rows

<!-- programs/guide_row_order -->
```atto
define pub inverted struct Order as
  pub let int id;
  pub let int total;
end

// The ids of the two largest orders, the largest first.
fnc two_largest(mut InvertedArray<Order> orders): Array<int> {
  orders.sort_by_key(|o| -> 0 - o.total);
  let mut Array<int> ids = new Array<int>();
  for (let int i = 0; i < orders.size && i < 2; set i <- i + 1) { ids.add(orders[i].id); }
  return take! ids;
}
```

Each way to take a row out has its price:

| Call | Order of the other rows | Work |
| --- | --- | --- |
| `rows.erase_swap(i)` | the last row moves to `i` | the same for every size |
| `rows.remove_at(i)` | stays | moves every later row |
| `rows.insert(i, row)` | stays | moves every later row |
| `rows.sort_by_key(\|r\| -> ...)` | by the key; equal keys keep their order | sorts |

`rows.snapshot(i)` gives a copy of a row. Later changes of the rows do not change the copy.

## A name for a row that stays valid

An index says where a row is now. After `erase_swap` another row may be there. `alloc/row_table` gives
each row a handle, which finds the row for as long as it exists.

<!-- programs/guide_row_handles -->
```atto
import module row_table from alloc.row_table;

define pub inverted class Enemy as
  pub let int health;
  pub constructor(int health) { self.health = health; }
  pub hit(int points): void { self.health = self.health - points; }
end

pub fnc main(): int {
  const mut enemies = new row_table.RowTable<Enemy>(1);
  const first = enemies.add(new Enemy(10));
  const second = enemies.add(new Enemy(30));
  enemies.remove(first);
  // `second` has another index now. Its handle still finds it.
  const int at = enemies.index_of(second);
  enemies.rows[at].hit(5);
  if at != 0 || enemies.rows[at].health != 25 do return 10; fi
  // The handle of a removed row says so, also when a new row takes its place.
  const third = enemies.add(new Enemy(50));
  if enemies.contains(first) || !enemies.contains(third) do return 11; fi
  return 42;
}
```

- `index_of(handle)` is -1 for a row that is gone. `rows[-1]` fails, so an old handle never reaches
  another row.
- Give each table its own number. A handle of one table means nothing in another.
- Add and remove rows with the methods of the table, and do not sort `rows`.

## In actors

An actor can keep an `InvertedArray<T>` in `state { }`. If a turn fails, the rows are afterwards as the
turn before left them. One array holds at most 1,048,576 rows, and the text of one actor's arrays at
most 64 MB, on the native compilers and on .NET. A turn that passes a limit fails.

## What does not work

- A row is not an object of its own, so nothing can keep a reference to `rows[i]`. Keep a handle or a
  copy.
- A method that waits cannot run on a row. Call it on a copy.
- While a loop lends rows to be changed, nothing else may use the array.
