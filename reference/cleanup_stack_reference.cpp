// HOST_REFERENCE_ONLY: bounded byte layout and scalar capture transaction.
// No actor scheduler, guest compiler, arbitrary destructors or borrow proof.
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <new>
#include <limits>

static bool forbid_new=false;
static std::size_t new_calls=0;
void* operator new(std::size_t n) {
    ++new_calls;
    if(forbid_new) throw std::bad_alloc{};
    if(void* p=std::malloc(n?n:1)) return p;
    throw std::bad_alloc{};
}
void* operator new[](std::size_t n) { return ::operator new(n); }
void operator delete(void* p) noexcept { std::free(p); }
void operator delete[](void* p) noexcept { std::free(p); }
void operator delete(void* p,std::size_t) noexcept { std::free(p); }
void operator delete[](void* p,std::size_t) noexcept { std::free(p); }
static void check(bool b) { if(!b) std::abort(); }
struct Extent { std::uint32_t start,end; };
static bool layout(std::uint32_t top,std::uint32_t limit,std::uint32_t bytes,
                   std::uint32_t align,Extent& out) {
    if(top>limit||!align||align>64||(align&(align-1))) return false;
    const auto pad=(0u-top)&(align-1);
    if(pad>limit-top||bytes>limit-top-pad) return false;
    out={top+pad,top+pad+bytes}; return true;
}
struct Stack {
    alignas(64) std::array<std::byte,256> storage{};
    std::uint32_t top=0,active=0;
    struct Pending { Extent e{}; std::uint32_t old=0,initialized=0; bool live=false; } p;
    bool reserve(std::uint32_t bytes,std::uint32_t align) {
        if(p.live) return false;
        Extent e{}; if(!layout(top,storage.size(),bytes,align,e)) return false;
        p={e,top,0,true}; return true;
    }
    bool append(std::byte value) {
        if(!p.live||p.initialized==p.e.end-p.e.start) return false;
        storage[p.e.start+p.initialized++]=value; return true;
    }
    bool commit() {
        if(!p.live||p.initialized!=p.e.end-p.e.start) return false;
        top=p.e.end; ++active; p={}; return true;
    }
    bool rollback() {
        if(!p.live) return false;
        for(std::uint32_t i=0;i<p.initialized;++i) storage[p.e.start+i]=std::byte{};
        p={}; return true;
    }
};
int main() {
    std::uint64_t layouts=0,transactions=0,extremes=0;
    bool trapped=false; forbid_new=true;
    try { void* volatile p=::operator new(8); ::operator delete(p); }
    catch(const std::bad_alloc&) { trapped=true; }
    check(trapped); const auto baseline=new_calls;
    for(std::uint32_t limit=0;limit<=96;++limit)
      for(std::uint32_t top=0;top<=97;++top)
       for(std::uint32_t bytes=0;bytes<=97;++bytes)
        for(std::uint32_t a=1;a<=64;a*=2) {
            Extent e{1234,5678}; const bool got=layout(top,limit,bytes,a,e);
            const auto rounded=((std::uint64_t(top)+a-1)/a)*a;
            const bool want=top<=limit&&rounded+bytes<=limit;
            check(got==want);
            if(got) check(e.start==rounded&&e.end==rounded+bytes&&e.start>=top&&e.end<=limit);
            else check(e.start==1234&&e.end==5678);
            ++layouts;
        }
    constexpr auto M=std::numeric_limits<std::uint32_t>::max();
    for(auto top:{0u,1u,M-64,M-1,M}) for(auto limit:{0u,64u,M-1,M})
      for(auto bytes:{0u,1u,64u,M}) for(auto a:{0u,1u,2u,3u,64u,128u}) {
        Extent e{1234,5678}; const bool got=layout(top,limit,bytes,a,e);
        const bool valid=a&&a<=64&&!(a&(a-1));
        const auto rounded=valid?((std::uint64_t(top)+a-1)/a)*a:0;
        const bool want=valid&&top<=limit&&rounded+bytes<=limit;
        check(got==want); if(got) check(e.start==rounded&&e.end==rounded+bytes);
        else check(e.start==1234&&e.end==5678);
        ++extremes;
      }
    for(std::uint32_t size=0;size<=96;++size) for(std::uint32_t fail=0;fail<=size;++fail)
      for(std::uint32_t a=1;a<=64;a*=2) {
        Stack s{}; check(s.reserve(3,1));
        for(int i=0;i<3;++i) check(s.append(std::byte{7}));
        check(s.commit()); check(s.reserve(size,a));
        check(!s.reserve(1,1));
        for(std::uint32_t i=0;i<fail;++i) check(s.append(std::byte{9}));
        if(fail==size) { check(!s.append(std::byte{9})); check(s.commit()); check(s.active==2); }
        else { check(!s.commit()); check(s.rollback()); check(s.active==1&&s.top==3); }
        check(!s.rollback()); check(!s.commit());
        for(int i=0;i<3;++i) check(s.storage[i]==std::byte{7});
        if(fail<size) for(std::size_t i=3;i<s.storage.size();++i) check(s.storage[i]==std::byte{});
        ++transactions;
      }
    check(new_calls==baseline); forbid_new=false;
    std::printf("layout=%llu extreme=%llu transactions=%llu new_trap=1 unexpected_new=%zu\n",
        (unsigned long long)layouts,(unsigned long long)extremes,(unsigned long long)transactions,new_calls-baseline);
}
