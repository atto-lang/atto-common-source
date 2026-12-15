// MODEL_ONLY: independent C++ parity candidate for atto-common-source #298.
// Identities are supplied by a trusted complete producer; this is not authentication.
#include <algorithm>
#include <array>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <vector>
#include <cassert>
using Id=std::uint32_t;
using Identity=std::array<std::uint8_t,32>;
using Rows=std::vector<std::vector<Id>>;
using Ids=std::vector<Identity>;
enum class Status { ok, layout_changed, invalid_budget, result_budget };
struct Result { Status status; std::vector<Id> ids; };
class RevisionGraph {
    Identity context_;
    Ids ids_, summaries_;
    Rows rows_;
    std::vector<std::size_t> offsets_;
    std::vector<Id> parents_;
public:
    RevisionGraph(Identity context, Ids ids, Ids summaries, Rows rows)
      :context_(context),ids_(std::move(ids)),summaries_(std::move(summaries)),rows_(std::move(rows)) {
        const auto n=rows_.size();
        if(!n || n>1000000 || ids_.size()!=n || summaries_.size()!=n || context_==Identity{}) throw std::invalid_argument("snapshot shape");
        for(std::size_t i=0;i<n;++i){
            if(ids_[i]==Identity{} || summaries_[i]==Identity{} || (i && !(ids_[i-1]<ids_[i]))) throw std::invalid_argument("identity");
        }
        std::size_t edges=0;
        for(const auto& row:rows_){
            if(row.size()>16000000-edges) throw std::invalid_argument("edge budget");
            edges+=row.size();
            for(std::size_t j=0;j<row.size();++j) if(row[j]>=n || (j && row[j-1]>=row[j])) throw std::invalid_argument("edge");
        }
        offsets_.assign(n+1,0);
        for(const auto& row:rows_) for(Id v:row) ++offsets_[v+1];
        for(std::size_t i=1;i<=n;++i) offsets_[i]+=offsets_[i-1];
        parents_.resize(edges); auto cursor=offsets_;
        for(std::size_t i=0;i<n;++i) for(Id v:rows_[i]) parents_[cursor[v]++]=static_cast<Id>(i);
    }
    // No externally supplied old index or seed mask. Full snapshot diff is O(V+E).
    // Return errors with empty output, never a partial invalidation set.
    Result invalidate_against(const RevisionGraph& next,std::size_t budget) const {
        if(ids_!=next.ids_) return {Status::layout_changed,{}};
        const auto n=rows_.size();
        if(budget>n) return {Status::invalid_budget,{}};
        std::vector<std::uint8_t> seen(n,0); std::vector<Id> work;
        auto visit=[&](Id v){
            if(seen[v]) return true;
            if(work.size()==budget) return false;
            work.push_back(v); seen[v]=1; return true;
        };
        for(std::size_t i=0;i<n;++i){
            if(context_!=next.context_ || summaries_[i]!=next.summaries_[i] || rows_[i]!=next.rows_[i])
                if(!visit(static_cast<Id>(i))) return {Status::result_budget,{}};
        }
        for(std::size_t i=0;i<work.size();++i){
            const auto v=work[i];
            for(auto j=offsets_[v];j<offsets_[v+1];++j) if(!visit(parents_[j])) return {Status::result_budget,{}};
        }
        std::sort(work.begin(),work.end()); return {Status::ok,std::move(work)};
    }
};
static Identity identity(std::uint32_t n){ Identity a{}; for(unsigned i=0;i<4;++i) a[31-i]=static_cast<std::uint8_t>(n>>(8*i)); return a; }
static Rows graph(unsigned bits){Rows r(3); unsigned k=0;for(Id i=0;i<3;++i)for(Id j=0;j<3;++j)if(i!=j){if(bits&(1u<<k))r[i].push_back(j);++k;}return r;}
// Independent fixed-point oracle: directly scans both forward graphs.
static std::vector<Id> oracle(const Rows& old,const Rows& next,const Ids& a,const Ids& b,bool context){
    std::vector<bool> invalid(old.size());
    for(std::size_t i=0;i<old.size();++i)invalid[i]=context||a[i]!=b[i]||old[i]!=next[i];
    bool changed=true;while(changed){changed=false;for(std::size_t i=0;i<old.size();++i)if(!invalid[i]){
        for(const auto* r:{&old[i],&next[i]})for(Id v:*r)if(invalid[v]){invalid[i]=true;changed=true;}
    }}
    std::vector<Id> result;for(std::size_t i=0;i<old.size();++i)if(invalid[i])result.push_back(static_cast<Id>(i));return result;
}
static void compare(const RevisionGraph& old,const RevisionGraph& next,const std::vector<Id>& expected,std::size_t budget){
    const auto result=old.invalidate_against(next,budget);
    if(expected.size()>budget){assert(result.status==Status::result_budget);assert(result.ids.empty());}
    else {assert(result.status==Status::ok);assert(result.ids==expected);}
}
int main(){
    unsigned cases=0,admitted=0,denied=0,contexts=0,layouts=0,malformed=0;
    const Ids ids{identity(1),identity(2),identity(3)}, baseline(3,identity(7));
    for(unsigned a=0;a<64;++a){
        const auto oldrows=graph(a);const RevisionGraph old(identity(9),ids,baseline,oldrows);
        for(unsigned b=0;b<64;++b)for(unsigned e=0;e<8;++e){
            auto nextrows=graph(b);auto summaries=baseline;
            for(unsigned i=0;i<3;++i)if(e&(1u<<i))summaries[i]=identity(8);
            const RevisionGraph next(identity(9),ids,summaries,nextrows);
            const auto expected=oracle(oldrows,nextrows,baseline,summaries,false);
            for(unsigned budget=0;budget<=3;++budget){compare(old,next,expected,budget);++cases;if(expected.size()>budget)++denied;else ++admitted;}
        }
        const RevisionGraph context(identity(10),ids,baseline,oldrows);
        for(unsigned budget=0;budget<=3;++budget){compare(old,context,{0,1,2},budget);++contexts;}
        auto changedids=ids;changedids[2]=identity(4);
        const RevisionGraph layout(identity(9),changedids,baseline,oldrows);
        auto r=old.invalidate_against(layout,3);assert(r.status==Status::layout_changed&&r.ids.empty());++layouts;
        r=old.invalidate_against(old,4);assert(r.status==Status::invalid_budget&&r.ids.empty());
        compare(old,old,{},0);
    }
    auto reject=[&](Identity context,Ids ids2,Ids summaries,Rows rows){try{RevisionGraph g(context,std::move(ids2),std::move(summaries),std::move(rows));assert(false);}catch(const std::invalid_argument&){++malformed;}};
    reject({},ids,baseline,graph(0));reject(identity(9),{identity(1),identity(1),identity(3)},baseline,graph(0));
    reject(identity(9),ids,Ids(3),graph(0));reject(identity(9),ids,baseline,Rows{{3},{},{}});
    reject(identity(9),ids,baseline,Rows{{1,1},{},{}});reject(identity(9),ids,baseline,Rows{{2,1},{},{}});
    reject(identity(9),ids,baseline,Rows{{},{}});reject(identity(9),{}, {},{});
    std::uint64_t seed=UINT64_C(0x37b39d17d21c34b1);auto rng=[&](){seed^=seed<<13;seed^=seed>>7;seed^=seed<<17;return seed;};
    unsigned wide=0;
    for(unsigned trial=0;trial<1024;++trial){
        const Id n=1+trial%256;Rows old(n);Ids ids2(n),summaries(n,identity(7));
        for(Id i=0;i<n;++i){ids2[i]=identity(i+1);for(Id j=0;j<n;++j)if(rng()%97==0)old[i].push_back(j);}
        auto next=old;auto nextsummary=summaries;nextsummary[rng()%n]=identity(8);
        for(unsigned k=0;k<4;++k){auto& row=next[rng()%n];Id v=rng()%n;auto pos=std::lower_bound(row.begin(),row.end(),v);if(pos!=row.end()&&*pos==v)row.erase(pos);else row.insert(pos,v);}
        const bool context=trial%17==0;
        const RevisionGraph a(identity(9),ids2,summaries,old), b(identity(context?10:9),ids2,nextsummary,next);
        const auto expected=oracle(old,next,summaries,nextsummary,context);
        compare(a,b,expected,n);compare(a,b,expected,rng()%(n+1));++wide;
    }
    assert(cases==131072 && admitted==36320 && denied==94752 && contexts==256 && layouts==64 && malformed==8 && wide==1024);
    std::cout<<"REVISION_PARITY_PASS exhaustive="<<cases<<" accepted="<<admitted<<" denied="<<denied<<" context="<<contexts<<" layout="<<layouts<<" malformed="<<malformed<<" wide="<<wide<<" wide_comparisons="<<wide*2<<'\n';
}
