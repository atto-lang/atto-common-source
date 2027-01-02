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
  if sharded_counter.resize_int(requests, 1) do
    stdio.stdout.write(sharded_counter.value_int(requests));
  fi
  return;
}
```

The example prints `43`. Choose the matching family of operations for each handle.

| Handle | Create at zero | Add | Read | Change active shards |
| --- | --- | --- | --- | --- |
| `ShardedCounter<int>` | `new_int(width)` | `add_int(handle, delta)` | `value_int(handle)` | `resize_int(handle, width)` |
| `ShardedCounter<u64>` | `new_u64(width)` | `handle.add(delta)` | `value_u64(handle)` | `resize_u64(handle, width)` |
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

Use `automatic_u64()` for the current scheduler width, or specify a width explicitly. The [u64 fixture](../fixtures/sharded-counter/u64.atto) exercises unsigned comparison, printing, concurrent addition and shrink. Use decimal literals with the `u64` suffix. Signed deltas and values above 2⁶⁴ − 1 are rejected.

```atto
val bytes: ShardedCounter<u64> = sharded_counter.new_u64(4);
bytes.add(18446744073709551615u64);
bytes.add(1u64);
val total: u64 = sharded_counter.value_u64(bytes); // 0
```

Existing signed handles still accept `add_u64(handle, high, low)`. The two arguments are unsigned 32-bit halves, high first. An out-of-range half returns false without an update. A valid pair encodes a single 64-bit delta and takes one atomic update, including when the low half carries. Read the signed bit pattern **once**, then decode both halves from that sample.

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

## Forge and Cranelift guest execution

The [shared frontend](../shared/counter_v1/mod.rs) resolves the exact module
selectors `atto.core/counter_math` and `atto.std/sharded_counter`, including
local aliases. Both backends embed the pinned Atto sources at build time.
They parse and type-check the actual library functions, including the
reduction loops, before generating guest code. A guest cannot supply library
bytes, a file path or a raw counter constructor. The same [CLI suite](../shared/counter_v1/cli_tests.rs)
checks both consumers using the fixtures above and generated programs.

Use `check`, `ir` or `run` with a single `.atto` file. Forge interprets the
checked register program with native C++ cells. Cranelift emits individual
native JIT functions for main, the Atto functions and each task body.
`check` and `ir` do not execute the guest. As with other scalar CLI programs,
a core-only integer main prints its return value followed by a newline.
A hosted void main writes exactly its stdout bytes after successful completion.

This profile supports a single public main, up to 32 immutable counter
bindings and 32 structured CPU tasks. Each task must capture one immutable
counter and be awaited exactly once. Guest loops use the zero-based counted
form with a literal bound up to 10 million, without nesting. The profile
limits source to 256 KiB of ASCII, 16,384 tokens and output to 1 MiB. It
does not provide arbitrary module loading, object emission or tenant execution.

`ATTO_COUNTER_WORKERS` selects 1 through 32 worker slots at startup. The
default uses available parallelism capped at 32. Workers are reused in
submission order and the root has a separate slot. Explicit counter resize
works while writers run. These two consumers keep the worker count fixed
during each run. The [runtime](../shared/counter_v1/runtime.rs) joins all
workers on success and on error, before the guest code can be released.

To check either installed CLI against this checkout, run the following
with its absolute path in `COUNTER_COMPILER`.

```sh
rustc --edition=2024 --test shared/counter_v1/cli_tests.rs -o /tmp/counter-cli-tests
COUNTER_COMPILER="$COUNTER_COMPILER" /tmp/counter-cli-tests
```

## Resize conformance

The [growth guest](../fixtures/sharded-counter/growth.atto) checks widths 0, 8,
4097 and 1 against the core policy and the hosted handle. Invalid resizes
preserve the layout and accumulated value. A successful grow preserves old
cells and allows new workers to update the added cells. After joining, a
shrink retains the full sum. The portable reduction calls `load_cell` on
each retained index. The existing `load_shard` spelling remains supported.

The [regrowth guest](../fixtures/sharded-counter/regrowth.atto) reuses an
intermediate width after a shrink. It expects `7|18|42|8|0|1.75` across
signed, unsigned and floating handles. The unsigned sum wraps at 2⁶⁴.

## Running the same guests across backends

Run [verify-sharded-counter.sh](../tools/verify-sharded-counter.sh) from the
Common checkout. Each invocation takes the execution mode and the compiler
command as separate arguments. These guests have a void main, so the check
compares **all** stdout bytes with the fixture header, including any extra
whitespace. It also checks the diagnostics for invalid widths, deltas and
unsigned literals. A rejection must leave stdout empty and produce no artifact.

The examples use absolute paths to existing builds. Set `JAVA_CP` and
`GRAAL_CP` to the respective backend's classes and dependencies. The LLVM
case needs a matching Clang. The Forge native case needs Rust with edition
2024 support and the runtime archive from the same build as the emitter.

```sh
check=tools/verify-sharded-counter.sh
"$check" cranelift "$CRANELIFT/target/debug/orescranelift"
"$check" forge "$FORGE_BUILD/oresforge"
COUNTER_RUNTIME="$FORGE_BUILD/libforge_counter_runtime.rlib" \
  "$check" forge-native "$FORGE_BUILD/oresforge"
COUNTER_RUNTIME="$LLVM_BUILD/libatto_hosted_counter.a" CXX="$CLANGXX" \
  "$check" llvm "$LLVM_BUILD/oreslang-llvmc"
"$check" java-jar java -cp "$JAVA_CP" dev.oreslang.launcher.OresMain
"$check" graal java -cp "$GRAAL_CP" dev.oreslang.launcher.OresMain
```

The Java JARs execute with only `java.base` available. Use `java-native`
with a Native Image toolchain to build an executable for each guest. Graal
output conformance alone does not establish which code Truffle optimized.
Forge's `forge` mode uses the interpreter. The separate `forge-native` mode
compiles emitted Rust and executes the result. The harness defaults
`ATTO_COUNTER_WORKERS` to two for backends that implement that setting.

## Native storage under allocation failure

The isolated allocation test starts a writer on a two-cell counter and
attempts to grow to 32. It fails each of the four segment allocations in
turn, checks that the old width still routes writes correctly, joins the
writer and verifies a successful retry. Shrink and regrowth within the
retained extent must make no further allocations.

Run the two sanitizer configurations in separate build directories.

```sh
cmake -S native -B build/asan -DATTO_COMMON_SANITIZERS=ON
cmake --build build/asan
UBSAN_OPTIONS=halt_on_error=1 ctest --test-dir build/asan --output-on-failure
cmake -S native -B build/tsan -DATTO_COUNTER_TSAN=ON
cmake --build build/tsan
TSAN_OPTIONS=halt_on_error=1 ctest --test-dir build/tsan -R sharded_counter --output-on-failure
```
