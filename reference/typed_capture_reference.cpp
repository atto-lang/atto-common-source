// HOST_REFERENCE_ONLY: typed in-place captures; not compiler/runtime parity.
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <optional>
#include <utility>

static void require(bool x) { if (!x) std::abort(); }
struct Ledger {
    std::array<unsigned,8> drops{};
    std::array<unsigned,8> order{};
    unsigned used=0;
};
struct Owned {
    Ledger* ledger;
    unsigned id;
    Owned(Ledger& l,unsigned n) noexcept : ledger(&l),id(n) {}
    Owned(const Owned&)=delete;
    Owned& operator=(const Owned&)=delete;
    Owned(Owned&& x) noexcept : ledger(std::exchange(x.ledger,nullptr)),id(x.id) {}
    ~Owned() { if(ledger) { require(id<8 && ledger->used<8); ++ledger->drops[id]; ledger->order[ledger->used++]=id; } }
};
struct Ticket { std::uint64_t context; std::uint32_t generation, serial; };
class Stack {
    struct Record {
        std::optional<Owned> first,second;
        std::uint32_t serial=0;
        bool eligible=false, invoked=false, pin_used=false;
        void clear() { second.reset(); first.reset(); serial=0; eligible=false; invoked=false; pin_used=false; }
    };
    std::array<Record,2> records{};
    const std::uint64_t context;
    std::uint32_t generation=0, serial=0;
    unsigned count=0,pins=0;
    bool live=false,pending=false;
    bool match(Ticket t) const {
        return live&&!pending&&count&&t.context==context&&t.generation==generation&&t.serial==records[count-1].serial;
    }
public:
    explicit Stack(std::uint64_t id) : context(id) { require(id!=0); }
    Stack(const Stack&)=delete;
    Stack& operator=(const Stack&)=delete;
    bool admit() { if(live||generation==std::numeric_limits<std::uint32_t>::max()) return false; ++generation; serial=0;live=true;return true; }
    bool reserve(bool eligible) {
        if(!live||pending||pins||count==records.size()||serial==std::numeric_limits<std::uint32_t>::max()) return false;
        auto& r=records[count]; require(!r.first&&!r.second); r.serial=++serial;r.eligible=eligible;pending=true;return true;
    }
    bool init(Owned& source) {
        if(!pending||!source.ledger) return false;
        auto& r=records[count];
        if(!r.first) r.first.emplace(std::move(source));
        else if(!r.second) r.second.emplace(std::move(source));
        else return false;
        return true;
    }
    bool commit(Ticket& t) { if(!pending||!records[count].first||!records[count].second) return false; t={context,generation,records[count].serial};++count;pending=false;return true; }
    bool rollback() { if(!pending) return false;records[count].clear();pending=false;return true; }
    // Restricted one-shot pin per record; multiple leases need independent identities.
    bool pin(Ticket t) { if(!match(t)||pins||records[count-1].pin_used) return false; records[count-1].pin_used=true; ++pins;return true; }
    bool unpin(Ticket t) { if(!match(t)||!pins) return false; --pins;return true; }
    bool invoke(Ticket t) { if(!match(t)) return false;auto& r=records[count-1];if(!r.eligible||r.invoked) return false;r.invoked=true;return true; }
    bool retire(Ticket t) { if(!match(t)||pins) return false;auto& r=records[count-1];if(r.eligible&&!r.invoked)return false;r.clear();--count;return true; }
    bool release() { if(!live||pending||count||pins) return false;live=false;return true; }
};
int main() {
    unsigned cases=0,denials=0;
    auto deny=[&](bool b){require(!b);++denials;};
    for(unsigned fail=0;fail<=2;++fail) for(unsigned mask=0;mask<4;++mask) for(unsigned rotation=0;rotation<8;++rotation) {
        {
            Ledger l{}; Stack a(1),b(2); Ticket x{},y{},z{};
            require(a.admit()&&b.admit());
            {
                auto id=[&](unsigned n){return (n+rotation)%8;};
                Owned r0(l,id(0)),r1(l,id(1)),r2(l,id(2)),r3(l,id(3)),r4(l,id(4)),r5(l,id(5)),r6(l,id(6)),r7(l,id(7));
                require(a.reserve(mask&1));require(a.init(r0)&&a.init(r1));deny(a.init(r0));require(a.commit(x));
                require(b.reserve(mask&2));require(b.init(r2)&&b.init(r3));require(b.commit(y));
                deny(b.invoke(x));deny(b.retire(x));deny(a.pin(y));
                require(a.reserve(false));
                if(fail>0) require(a.init(r4));
                if(fail>1) require(a.init(r5));
                deny(a.retire(x));deny(a.release());
                if(fail<2) { deny(a.commit(z));require(a.rollback());if(fail)require(l.drops[id(4)]==1);require(l.drops[id(5)]==0); }
                else { require(a.commit(z));deny(a.retire(x));deny(a.invoke(z));require(a.retire(z));require(l.drops[id(4)]==1&&l.drops[id(5)]==1);require(l.order[0]==id(5)&&l.order[1]==id(4)); }
                require(a.pin(x));deny(a.pin(x));deny(a.reserve(false));deny(a.retire(x));require(a.unpin(x));deny(a.unpin(x));deny(a.pin(x));
                if(mask&1){deny(a.retire(x));require(a.invoke(x));deny(a.invoke(x));}else deny(a.invoke(x));
                const auto before=l.used;require(a.retire(x));require(l.order[before]==id(1)&&l.order[before+1]==id(0));deny(a.retire(x));
                require(a.release());require(a.admit());require(a.reserve(false));require(a.init(r6)&&a.init(r7));require(a.commit(z));
                deny(a.retire(x));deny(a.retire(y));require(a.retire(z));require(a.release());
                if(mask&2) { require(b.invoke(y)); }
                require(b.retire(y));require(b.release());
            }
            for(auto n:l.drops) { require(n==1); }
            require(l.used==8);++cases;
        }
    }
    std::printf("typed_cases=%u rejected_operations=%u resources_destroyed=%u\n",cases,denials,cases*8);
}
