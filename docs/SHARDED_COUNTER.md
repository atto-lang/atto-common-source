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

## Scheduler and unsigned operations

Use `automatic_int()` or `automatic_float()` to let the scheduler choose the write width. Each update may use the current carrier pool's width and slot. Workers outside a pool may share fallback cells. A successful explicit resize switches to a fixed width. Neither switching pools nor retiring workers clears a cell. This is a locality hint, with no thread affinity guarantee.

For unsigned counts, use the integer handle with `add_u64(handle, high, low)`. The two arguments are unsigned 32-bit halves, high first. An out-of-range half returns false without an update. A valid pair encodes a single 64-bit delta and takes one atomic update, including when the low half carries. Read the signed bit pattern **once**, then decode both halves from that sample.

```atto
val count = sharded_counter.automatic_int();
val accepted = sharded_counter.add_u64(count, 4294967295, 4294967295);
val sample = sharded_counter.value_int(count);
val high = counter_math.u64_high(sample);
val low = counter_math.u64_low(sample);
```

The [unsigned fixture](../fixtures/sharded-counter/unsigned.atto) includes both imports and checks wraparound. The [resize fixture](../fixtures/sharded-counter/resize.atto) allows intermediate reads anywhere within the possible range of positive increments and requires the exact total after joining both writers.

The [native host primitive](../native/include/atto/sharded_counter_v1.hpp) starts with one inline padded cell. Growth allocates stable segments of 1, 2, 4, … cells up to a caller-selected limit of 4096. Physical storage rounds up to the next power of two, capped at the limit. Reads visit only the exact high-water width. Failed growth leaves the previous layout intact. Shrink and regrowth within existing storage allocate nothing.

Only resizers take a mutex. Adds and shard loads acquire the published layout and access a single atomic cell. Hosts supply worker slots, enforce capability checks and keep storage alive until all users join. The portable read loop remains in Atto. Host tests cover atomic operations and resizing separately from guest compiler integration.
