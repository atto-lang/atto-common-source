// MODEL_ONLY: identity continuity, not proof or artifact admission.
#include <algorithm>
#include <cassert>
#include <cstdint>
#include <iostream>
#include <functional>
#include <limits>
#include <map>
#include <stdexcept>
#include <vector>
using Id = std::uint32_t;
using Epoch = std::uint64_t;
struct Token { Epoch scope; Id id; Epoch incarnation; };
enum class Status { ok, stale, invalid, exhausted };
class Ledger {
    Epoch scope_, revision_, limit_;
    std::map<Id,Epoch> live_;
public:
    // Caller must allocate a unique non-reused scope for each ledger lifetime.
    explicit Ledger(Epoch scope,Epoch limit=UINT64_MAX):scope_(scope),revision_(0),limit_(limit){
        if(!scope || !limit)throw std::invalid_argument("scope/limit");
    }
    Ledger(const Ledger&)=delete; Ledger& operator=(const Ledger&)=delete;
    Epoch revision() const {return revision_;}
    Status advance(Epoch expected,const std::vector<Id>& next){
        if(expected!=revision_)return Status::stale;
        if(next.size()>1000000||(!next.empty()&&next.front()==0)||
           std::adjacent_find(next.begin(),next.end(),std::greater_equal<Id>())!=next.end())return Status::invalid;
        if(revision_==limit_)return Status::exhausted;
        const auto fresh=revision_+1;
        std::map<Id,Epoch> staged;
        for(Id id:next){const auto it=live_.find(id);staged.emplace(id,it==live_.end()?fresh:it->second);}
        // Allocation failures before swap cannot publish state or advance the epoch.
        live_.swap(staged);revision_=fresh;return Status::ok;
    }
    Token token(Id id) const {const auto it=live_.find(id);return {scope_,id,it==live_.end()?0:it->second};}
    bool matches(Token t) const {
        const auto it=live_.find(t.id);
        return t.scope==scope_&&t.incarnation!=0&&it!=live_.end()&&it->second==t.incarnation;
    }
};
static std::vector<Id> ids(unsigned mask){std::vector<Id> r;for(Id i=1;i<=3;++i)if(mask&(1u<<(i-1)))r.push_back(i);return r;}
int main(){
    unsigned histories=0,transitions=0;std::uint64_t token_checks=0;
    // All length-five membership histories, with independent continuity oracle.
    for(unsigned code=0;code<(1u<<15);++code){
        Ledger ledger(1,5);std::vector<Token> saved;Epoch oracle[4]{};unsigned prev=0;
        for(unsigned step=1;step<=5;++step){
            const unsigned mask=(code>>(3*(step-1)))&7;
            assert(ledger.advance(step-1,ids(mask))==Status::ok);++transitions;
            for(Id i=1;i<=3;++i){const unsigned bit=1u<<(i-1);
                if(!(mask&bit))oracle[i]=0;else if(!(prev&bit))oracle[i]=step;
                const auto t=ledger.token(i);assert(t.incarnation==oracle[i]);saved.push_back(t);
            }
            for(const auto t:saved){assert(ledger.matches(t)==(t.incarnation!=0&&t.incarnation==oracle[t.id]));++token_checks;}
            assert(ledger.advance(step-1,ids(mask))==Status::stale);
            assert(ledger.advance(step,{1,1})==Status::invalid);
            assert(ledger.advance(step,{2,1})==Status::invalid);
            assert(ledger.advance(step,{0})==Status::invalid);
            assert(ledger.revision()==step);
            for(Id i=1;i<=3;++i)assert(ledger.token(i).incarnation==oracle[i]);
            prev=mask;
        }
        assert(ledger.advance(5,{})==Status::exhausted);assert(ledger.revision()==5);
        for(Id i=1;i<=3;++i)assert(ledger.token(i).incarnation==oracle[i]);
        ++histories;
    }
    Ledger a(10),b(11);assert(a.advance(0,{1})==Status::ok);assert(b.advance(0,{1})==Status::ok);
    const auto old=a.token(1);assert(!b.matches(old));assert(a.advance(1,{})==Status::ok);assert(!a.matches(old));
    assert(a.advance(2,{1})==Status::ok);assert(!a.matches(old));assert(a.matches(a.token(1)));
    assert(histories==32768&&transitions==163840&&token_checks==1474560);
    std::cout<<"INCARNATION_PASS histories="<<histories<<" transitions="<<transitions<<" token_checks="<<token_checks<<'\n';
}
