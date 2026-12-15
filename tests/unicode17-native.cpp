// Native host-only qualification of immutable Unicode tables and numeric heap envelopes.
#include "../contracts/unicode/generated/xid17.hpp"
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <array>
using namespace atto::unicode17;
constexpr std::uint64_t limit=std::uint64_t{1}<<32;
// Arithmetic only: not allocation/loan/actor authority.
constexpr bool within(std::uint64_t offset,std::uint64_t length,std::uint64_t capacity) noexcept {
    return capacity<=limit && offset<=capacity && length<=capacity-offset;
}
constexpr bool allocation_view(std::uint64_t heap_capacity,std::uint64_t base,std::uint64_t extent,
                               std::uint64_t relative,std::uint64_t length) noexcept {
    return within(base,extent,heap_capacity) && within(relative,length,extent);
}
template<std::size_t N>
void verify(const std::array<Range,N>& ranges,std::uint64_t expected,bool(*lookup)(std::uint32_t) noexcept) {
    // Test-only dense image, never part of guest runtime.
    static std::array<unsigned char,0x110000> oracle{};
    oracle.fill(0);
    for(auto r:ranges) for(auto cp=r.lo;cp<=r.hi;++cp) oracle[cp]=1;
    std::uint64_t count=0;
    for(std::uint32_t cp=0;cp<oracle.size();++cp){
        const bool actual=lookup(cp);
        assert(actual==bool(oracle[cp]));
        count+=actual;
    }
    assert(count==expected);
    assert(!lookup(0x110000u));assert(!lookup(0xffffffffu));
}
int main(){
    static_assert(sizeof(start_ranges)+sizeof(continue_ranges)==11976);
    verify(start_ranges,145893,xid_start);verify(continue_ranges,149221,xid_continue);
    std::uint64_t comparisons=0;
    for(std::uint64_t cap=0;cap<=15;++cap)
      for(std::uint64_t base=0;base<=16;++base)
       for(std::uint64_t size=0;size<=16;++size)
        for(std::uint64_t rel=0;rel<=16;++rel)
         for(std::uint64_t n=0;n<=16;++n){
           const bool expected=base+size<=cap && rel+n<=size;
           assert(allocation_view(cap,base,size,rel,n)==expected);++comparisons;
         }
    assert(within(limit-1,1,limit)); assert(within(limit,0,limit));
    assert(!within(limit,1,limit)); assert(!within(limit-1,2,limit));
    assert(!within(0,0,limit+1)); assert(!within(std::numeric_limits<std::uint64_t>::max(),1,limit));
    assert(!within(1,std::numeric_limits<std::uint64_t>::max(),limit));
    assert(allocation_view(limit,limit-4,4,3,1)); assert(allocation_view(limit,limit-4,4,4,0));
    assert(!allocation_view(limit,limit-4,4,4,1)); assert(!allocation_view(limit,limit-3,4,0,1));
    std::printf("HOST_ONLY property comparisons=2228224; span combinations=%llu; edge controls=11; static range payload=%zu bytes\n",
       static_cast<unsigned long long>(comparisons),sizeof(start_ranges)+sizeof(continue_ranges));
}
