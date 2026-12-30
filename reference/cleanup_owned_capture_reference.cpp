// HOST_REFERENCE_ONLY: inline move-only capture construction and destruction.
#include <array>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <new>
#include <optional>
#include <utility>
static void check(bool b) { if (!b) std::abort(); }
static bool deny_alloc=false;
static unsigned alloc_calls=0;
void* operator new(std::size_t n) { ++alloc_calls; if(deny_alloc) throw std::bad_alloc{}; if(void* p=std::malloc(n?n:1)) return p; throw std::bad_alloc{}; }
void* operator new[](std::size_t n) { return ::operator new(n); }
void operator delete(void* p) noexcept { std::free(p); }
void operator delete[](void* p) noexcept { std::free(p); }
void operator delete(void* p,std::size_t) noexcept { std::free(p); }
void operator delete[](void* p,std::size_t) noexcept { std::free(p); }
void* operator new(std::size_t n,std::align_val_t a) {
    ++alloc_calls; if(deny_alloc) throw std::bad_alloc{};
    const auto align=static_cast<std::size_t>(a); if(n>static_cast<std::size_t>(-1)-(align-1)) throw std::bad_alloc{};
    if(void* p=std::aligned_alloc(align,((n?n:1)+align-1)&~(align-1))) return p;
    throw std::bad_alloc{};
}
void* operator new[](std::size_t n,std::align_val_t a) { return ::operator new(n,a); }
void operator delete(void* p,std::align_val_t) noexcept { std::free(p); }
void operator delete[](void* p,std::align_val_t) noexcept { std::free(p); }
void operator delete(void* p,std::size_t,std::align_val_t) noexcept { std::free(p); }
void operator delete[](void* p,std::size_t,std::align_val_t) noexcept { std::free(p); }
struct Ledger {
    std::array<unsigned,8> live{}, drops{}, uses{};
    std::array<unsigned,8> order{}; unsigned count=0;
};
struct alignas(64) Resource {
    Ledger* ledger; unsigned id;
    Resource(Ledger& l,unsigned i):ledger(&l),id(i) { check(!l.live[i]&&!l.drops[i]); l.live[i]=1; }
    Resource(const Resource&)=delete;
    Resource& operator=(const Resource&)=delete;
    Resource(Resource&& r) noexcept:ledger(std::exchange(r.ledger,nullptr)),id(r.id) { check(ledger&&ledger->live[id]); }
    Resource& operator=(Resource&&)=delete;
    ~Resource() { if(ledger){check(ledger->live[id]==1&&!ledger->drops[id]);ledger->live[id]=0;++ledger->drops[id];ledger->order[ledger->count++]=id;} }
    void use() const { check(ledger&&ledger->live[id]&&!ledger->drops[id]);++ledger->uses[id]; }
};
using Source=std::array<std::optional<Resource>,3>;
struct Record {
    Source capture{}; unsigned count=0; bool active=false;
    void destroy() { while(count)capture[--count].reset(); active=false; }
};
struct Frame {
    std::array<Record,2> records{}; unsigned count=0; bool parked=false,draining=false,pinned=false;
    unsigned invocations=0; int result=0;
    bool register_from(Source& source,unsigned n,unsigned fail) {
        if(parked||draining||count==records.size()||n>source.size()||fail>n)return false;
        for(unsigned i=0;i<n;++i)if(!source[i]||!source[i]->ledger)return false;
        auto& r=records[count];check(!r.active&&!r.count);
        for(unsigned i=0;i<n;++i){
            if(i==fail){r.destroy();return false;}
            r.capture[i].emplace(std::move(*source[i]));source[i].reset();++r.count;
        }
        r.active=true;++count;return true;
    }
    bool park(){if(parked||draining)return false;parked=true;return true;}
    bool resume(){if(!parked||draining)return false;parked=false;return true;}
    bool begin(bool cancel,int value){if(draining||(!cancel&&parked))return false;draining=true;parked=false;result=cancel?0:value;return true;}
    bool step(){if(!draining||!count)return false;auto& r=records[count-1];check(r.active);r.active=false;++invocations;for(unsigned i=0;i<r.count;++i)r.capture[i]->use();r.destroy();--count;return true;}
    bool release(){if(!draining||count||pinned)return false;draining=false;return true;}
};
int main(){
    deny_alloc=true;unsigned traps=0;
    try{void* volatile p=::operator new(1);::operator delete(p);}catch(const std::bad_alloc&){++traps;}
    try{void* volatile p=::operator new(64,std::align_val_t{64});::operator delete(p,std::align_val_t{64});}catch(const std::bad_alloc&){++traps;}
    check(traps==2);const unsigned baseline=alloc_calls;
    unsigned scenarios=0,partial=0,registered=0,destroyed=0,invoked=0,denials=0;
    auto deny=[&](bool b){check(!b);++denials;};
    for(unsigned n=0;n<=3;++n)for(unsigned fail=0;fail<=n;++fail)
     for(unsigned cancel=0;cancel<2;++cancel)for(unsigned pin=0;pin<2;++pin)
      for(unsigned cycles=0;cycles<=3;++cycles) {
        Ledger l;Frame a,b;Source first,second,sibling;
        first[0].emplace(l,0);sibling[0].emplace(l,7);
        for(unsigned i=0;i<n;++i)second[i].emplace(l,i+1);
        check(a.register_from(first,1,1));check(b.register_from(sibling,1,1));
        check(b.park());a.pinned=pin!=0;
        const bool ok=a.register_from(second,n,fail);check(ok==(fail==n));
        if(ok)++registered;else{++partial;check(a.count==1&&l.count==fail);for(unsigned i=0;i<fail;++i)check(l.order[i]==fail-i);}
        for(unsigned i=0;i<n;++i){check(second[i].has_value()==(!ok&&i>=fail));if(second[i])check(l.live[i+1]);}
        for(unsigned i=0;i<cycles;++i){check(a.park());deny(a.register_from(second,0,0));check(a.resume());}
        if(cancel)check(a.park());
        check(a.begin(cancel!=0,42));deny(a.release());
        while(a.count){check(a.step());++invoked;check(l.live[7]&&l.uses[7]==0);}
        deny(a.step());check(a.result==(cancel?0:42));
        if(pin){deny(a.release());a.pinned=false;}
        check(a.release());deny(a.release());
        check(l.uses[0]==1&&l.drops[0]==1);
        const unsigned moved=ok?n:fail;check(l.count==moved+1);
        for(unsigned i=0;i<moved;++i)check(l.order[i]==moved-i);
        check(l.order[moved]==0);
        for(unsigned i=0;i<n;++i){check(l.uses[i+1]==static_cast<unsigned>(ok));if(second[i])second[i].reset();check(l.drops[i+1]==1&&!l.live[i+1]);}
        check(b.resume());check(b.begin(false,7));check(b.step());++invoked;check(b.release());check(b.result==7);
        check(l.uses[7]==1&&l.drops[7]==1&&!l.live[7]);
        check(l.count==n+2);destroyed+=l.count;++scenarios;
      }
    check(alloc_calls==baseline);deny_alloc=false;
    std::printf("scenarios=%u partial=%u committed_second=%u destructors=%u invokes=%u denials=%u allocator_controls=%u unexpected_new=%u\n",scenarios,partial,registered,destroyed,invoked,denials,traps,alloc_calls-baseline);
}
