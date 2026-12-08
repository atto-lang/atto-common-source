// HOST_REFERENCE_ONLY: fixed-capacity scalar records, no guest or scheduler proof.
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <new>
static void require(bool x) { if (!x) std::abort(); }
static bool forbidden=false;
static unsigned allocations=0;
void* operator new(std::size_t n) { ++allocations; if(forbidden) throw std::bad_alloc{}; if(auto p=std::malloc(n?n:1)) return p; throw std::bad_alloc{}; }
void* operator new[](std::size_t n) { return ::operator new(n); }
void operator delete(void* p) noexcept { std::free(p); }
void operator delete[](void* p) noexcept { std::free(p); }
void operator delete(void* p,std::size_t) noexcept { std::free(p); }
void operator delete[](void* p,std::size_t) noexcept { std::free(p); }
struct Ticket { std::uint32_t context,generation,serial; };
struct Stack {
    const std::uint32_t context;
    explicit Stack(std::uint32_t id) : context(id) { require(id!=0); }
    Stack(const Stack&)=delete;
    Stack& operator=(const Stack&)=delete;
    struct Record { std::uint32_t old,start,end,serial; bool eligible,invoked; };
    alignas(64) std::array<std::byte,128> bytes{};
    std::array<Record,4> records{};
    std::uint32_t top=0,count=0,generation=0,serial=0,initialized=0;
    Record pending{};
    bool live=false,reserved=false,pinned=false;
    bool admit() {
        if(live||generation==std::numeric_limits<std::uint32_t>::max()) return false;
        ++generation; serial=0; live=true; return true;
    }
    bool reserve(std::uint32_t size,std::uint32_t align,bool eligible) {
        if(!live||reserved||count==records.size()||serial==std::numeric_limits<std::uint32_t>::max()||!align||align>64||(align&(align-1))) return false;
        const auto pad=(0u-top)&(align-1);
        if(pad>bytes.size()-top||size>bytes.size()-top-pad) return false;
        pending={top,top+pad,top+pad+size,++serial,eligible,false}; initialized=0; reserved=true; return true;
    }
    bool append(std::byte v) {
        if(!reserved||initialized==pending.end-pending.start) return false;
        bytes[pending.start+initialized++]=v; return true;
    }
    bool commit(Ticket& out) {
        if(!reserved||initialized!=pending.end-pending.start) return false;
        records[count++]=pending; top=pending.end; out={context,generation,pending.serial}; pending={}; initialized=0; reserved=false; return true;
    }
    bool rollback() {
        if(!reserved) return false;
        for(auto i=pending.start;i<pending.start+initialized;++i) bytes[i]=std::byte{};
        pending={}; initialized=0; reserved=false; return true;
    }
    bool matches(Ticket t) const { return live&&!reserved&&count&&t.context==context&&t.generation==generation&&t.serial==records[count-1].serial; }
    bool invoke(Ticket t) {
        if(!matches(t)) return false;
        auto& r=records[count-1]; if(!r.eligible||r.invoked) return false;
        r.invoked=true; return true;
    }
    bool retire(Ticket t) {
        if(!matches(t)||pinned) return false;
        const auto r=records[count-1]; if(r.eligible&&!r.invoked) return false;
        for(auto i=r.old;i<r.end;++i) bytes[i]=std::byte{};
        top=r.old; records[--count]={}; return true;
    }
    bool release() {
        if(!live||count||reserved||pinned||top) return false;
        live=false; return true;
    }
};
int main() {
    forbidden=true; bool trap=false;
    try { void* volatile p=::operator new(1); ::operator delete(p); } catch(const std::bad_alloc&) { trap=true; }
    require(trap); const auto baseline=allocations;
    std::uint64_t cases=0,denials=0;
    const auto deny=[&](bool result){require(!result);++denials;};
    for(unsigned a=1;a<=64;a*=2) for(unsigned size=0;size<=64;++size)
     for(unsigned fail=0;fail<=size;++fail) for(unsigned mask=0;mask<4;++mask) {
        Stack s{1}; Ticket first{},second{},third{},fourth{};
        require(s.admit()); require(s.reserve(3,1,mask&1));
        for(unsigned i=0;i<3;++i) require(s.append(std::byte{7}));
        require(s.commit(first)); require(s.reserve(size,a,mask&2));
        deny(s.release()); deny(s.retire(first));
        for(unsigned i=0;i<fail;++i) require(s.append(std::byte{9}));
        if(fail<size) { deny(s.commit(second)); require(s.rollback()); require(s.top==3&&s.count==1); }
        else {
            require(s.commit(second)); require(s.top==((3+a-1)/a)*a+size);
            deny(s.retire(first));
            if(mask&2) { deny(s.retire(second)); require(s.invoke(second)); deny(s.invoke(second)); }
            else deny(s.invoke(second));
            s.pinned=true; deny(s.retire(second)); s.pinned=false;
            require(s.retire(second)); deny(s.retire(second));
        }
        require(s.reserve(0,1,false)); require(s.commit(second));
        require(s.reserve(0,1,false)); require(s.commit(third));
        require(s.reserve(0,1,false)); require(s.commit(fourth));
        deny(s.reserve(0,1,false)); // zero-byte records still consume metadata quota
        require(s.retire(fourth)); require(s.retire(third)); require(s.retire(second));
        for(unsigned i=0;i<3;++i) require(s.bytes[i]==std::byte{7});
        for(unsigned i=3;i<s.bytes.size();++i) require(s.bytes[i]==std::byte{});
        if(mask&1){deny(s.retire(first));require(s.invoke(first));deny(s.invoke(first));} else deny(s.invoke(first));
        require(s.retire(first)); require(s.release()); deny(s.release());
        require(s.admit()); require(s.reserve(0,1,false)); require(s.commit(second));
        deny(s.retire(first)); require(s.retire(second)); require(s.release());
        for(auto b:s.bytes) require(b==std::byte{});
        ++cases;
     }
    Stack s{1}; s.generation=std::numeric_limits<std::uint32_t>::max(); deny(s.admit());
    // Distinct simultaneously live contexts with deliberately colliding local ticket fields.
    std::uint64_t cross=0;
    for(unsigned a=1;a<=64;a*=2) for(unsigned size=0;size<=64;++size)
      for(unsigned mask=0;mask<4;++mask) {
        Stack left{1},right{2}; Ticket l{},r{};
        require(left.admit()&&right.admit());
        require(left.reserve(size,a,mask&1)&&right.reserve(size,a,mask&2));
        for(unsigned i=0;i<size;++i) {
            require(left.append(std::byte{7})); require(right.append(std::byte{9}));
        }
        require(left.commit(l)&&right.commit(r));
        require(l.generation==r.generation&&l.serial==r.serial&&l.context!=r.context);
        deny(left.invoke(r)); deny(right.invoke(l));
        deny(left.retire(r)); deny(right.retire(l));
        require(left.count==1&&right.count==1);
        for(unsigned i=0;i<size;++i) {
            require(left.bytes[i]==std::byte{7}); require(right.bytes[i]==std::byte{9});
        }
        if(mask&1) require(left.invoke(l)); else deny(left.invoke(l));
        if(mask&2) require(right.invoke(r)); else deny(right.invoke(r));
        require(left.retire(l)&&right.retire(r));
        require(left.release()&&right.release());
        ++cross;
      }
    std::printf("cross_context_cases=%llu\n",(unsigned long long)cross);
    require(allocations==baseline); forbidden=false;
    std::printf("cases=%llu denials=%llu ordinary_new_trap=1 unexpected_new=%u\n",(unsigned long long)cases,(unsigned long long)denials,allocations-baseline);
}
