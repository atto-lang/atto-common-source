// Isolate the replacement allocation function in this test executable.
// Only the thread growing the counter injects failures. No production hooks.
#include "atto/sharded_counter_v1.hpp"
#include <atomic>
#include <cstdlib>
#include <new>
#include <thread>

namespace {
thread_local int fail_after = -1;

void require(bool ok) {
    if (!ok) std::abort();
}
}

void* operator new[](std::size_t size, std::align_val_t alignment,
                     const std::nothrow_t&) noexcept {
    if (fail_after >= 0 && fail_after-- == 0) return nullptr;
    try {
        return ::operator new[](size, alignment);
    } catch (const std::bad_alloc&) {
        return nullptr;
    }
}

int main() {
    using atto::sharded_counter_v1::Counter;
    Counter<std::uint64_t, 32> counter;
    require(counter.set_parallelism(2));
    counter.add(0, 7);
    counter.add(1, 11);

    std::atomic<bool> started{false}, stop{false};
    std::uint64_t visits = 0;
    std::thread writer([&] {
        do {
            counter.add(31, 1);
            ++visits;
            started.store(true, std::memory_order_release);
        } while (!stop.load(std::memory_order_acquire));
    });
    while (!started.load(std::memory_order_acquire)) std::this_thread::yield();

    // Width 2 to 32 needs four new segments. Exercise failure after each
    // possible prefix, including after three segments have been allocated.
    for (int prefix = 0; prefix < 4; ++prefix) {
        fail_after = prefix;
        require(!counter.set_parallelism(32));
        require(fail_after == -1);
        require(counter.retained_shards() == 2);
        require(counter.load_shard(0) == 7u + static_cast<unsigned>(prefix) && !counter.load_shard(2));
        counter.add(30, 1);
        require(counter.load_shard(0) == 8u + static_cast<unsigned>(prefix));
    }
    stop.store(true, std::memory_order_release);
    writer.join();
    require(visits > 0 && counter.load_shard(1) == 11 + visits);

    require(counter.set_parallelism(32));
    for (std::size_t i = 2; i < 32; ++i) require(counter.load_shard(i) == 0);
    counter.add(31, 13);
    // Neither shrink nor reuse of a retired segment may allocate.
    fail_after = 0;
    require(counter.set_parallelism(1) && counter.set_parallelism(32));
    require(fail_after == 0);
    fail_after = -1;
    require(counter.load_shard(0) == 11 && counter.load_shard(1) == 11 + visits);
    require(counter.load_shard(31) == 13);
}
