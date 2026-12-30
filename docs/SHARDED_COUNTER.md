# Sharded counters

Import `atto.std/sharded_counter` on hosted targets that implement the shared counter handle. Writers update a single local shard. A read visits the retained shards in index order, so its cost grows with the largest parallelism used. A concurrent read can combine samples from different moments. Join writers before reading the final total. Use the task synchronization mechanism to publish other memory.

```atto
import module sharded_counter from "atto.std/sharded_counter";
pub async fnc main(): void {
  val requests = sharded_counter.new_int(4);
  val Future<void> worker = cpu task {
    sharded_counter.add_int(requests, 42);
    return;
  };
  sharded_counter.add_int(requests, 1);
  await worker;
  if sharded_counter.resize_int(requests, 1) then
    stdio.stdout.write(sharded_counter.value_int(requests));
  fi
  return;
}
```

The example prints `43`. Choose the matching family of operations for each handle.

| Handle | Create at zero | Add | Read | Change active shards |
| --- | --- | --- | --- | --- |
| `ShardedCounter<int>` | `new_int(width)` | `add_int(handle, delta)` | `value_int(handle)` | `resize_int(handle, width)` |
| `ShardedCounter<float>` | `new_float(width)` | `add_float(handle, delta)` | `value_float(handle)` | `resize_float(handle, width)` |

Construction rejects widths outside 1 through 4096. Resize returns false for an invalid width and preserves the previous layout. Shrink changes which shards receive new writes. All previously allocated cells remain readable. Integer updates and reduction wrap modulo 2⁶⁴. Floating-point results reflect binary64 rounding both within shards and during reduction.

## Backend contract

The shared `core/counter_math` module implements width validation and signed wrapping addition using checked operations. The hosted `std/sharded_counter` module owns construction, update and resize entry points and the reduction loops. The target runtime provides the following operations on an opaque, task-shareable handle.

* Construction allocates independent zeroed cells and enforces the target's shared-memory authority. Task capture preserves identity. Actor mailbox admission requires a separate transport contract.
* `add(delta)` atomically updates one cell selected by the executing worker. Multiple writers can share a cell. Spread hot cells across cache lines.
* `set_parallelism(width)` serializes layout changes, preserves old cell identities and publishes new cells before a larger extent becomes observable. In-flight updates may finish on the old layout.
* `retained_shards()` returns the high-water count. `load_shard(index)` atomically samples one retained cell and rejects out-of-range indices. A read can safely use the extent it observed at entry even across a resize.

Run the programs under [fixtures/sharded-counter](../fixtures/sharded-counter) through the target's normal compiler and packaged module loader. Each program carries its expected output or rejection in the header. The pure arithmetic case only needs `core`. The hosted task case requires a scheduler and shared memory.
