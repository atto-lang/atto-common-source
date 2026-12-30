// MODEL_ONLY: fixed dense identities, trusted complete direct-change mask.
// Immutable old reverse index; no compiler or concurrent publication authority.
#include <algorithm>
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <stdexcept>
#include <set>
#include <vector>
using Id=std::uint32_t;
using Rows=std::vector<std::vector<Id>>;
using Mask=std::vector<std::uint8_t>;
class ReverseIndex {
    std::vector<std::size_t> offsets_;
    std::vector<Id> parents_;
    static void validate(const Rows& rows) {
        if(rows.empty()||rows.size()>1000000) throw std::invalid_argument("node count");
        std::size_t edges=0;
        for(const auto& row:rows){
            if(row.size()>16000000-edges) throw std::invalid_argument("edge budget");
            edges+=row.size();
            for(std::size_t k=0;k<row.size();++k)
                if(row[k]>=rows.size()||(k&&row[k-1]>=row[k])) throw std::invalid_argument("edge order or target");
        }
    }
public:
    explicit ReverseIndex(const Rows& rows) {
        validate(rows);
        offsets_.resize(rows.size()+1);
        for(const auto& row:rows)for(Id v:row)++offsets_[v+1];
        for(std::size_t i=1;i<offsets_.size();++i)offsets_[i]+=offsets_[i-1];
        parents_.resize(offsets_.back());auto cursor=offsets_;
        for(std::size_t u=0;u<rows.size();++u)for(Id v:rows[u])parents_[cursor[v]++]=static_cast<Id>(u);
    }
    // A trusted caller seeds every changed outgoing row and direct summary.
    // The API returns invalidation only, never permission to reuse code.
    Mask cone(const Mask& seeds) const {
        const auto n=offsets_.size()-1;
        if(seeds.size()!=n)throw std::invalid_argument("seed size");
        Mask seen=seeds;std::vector<Id> work;
        for(std::size_t i=0;i<n;++i){
            if(seeds[i]>1)throw std::invalid_argument("seed value");
            if(seeds[i])work.push_back(static_cast<Id>(i));
        }
        for(std::size_t i=0;i<work.size();++i){
            const Id v=work[i];
            for(auto j=offsets_[v];j<offsets_[v+1];++j){
                const Id u=parents_[j];
                if(!seen[u]){seen[u]=1;work.push_back(u);}
            }
        }
        return seen;
    }
    // Sparse requests avoid O(V) initialization and output. Duplicates are
    // idempotent, total seed count is bounded, and output is canonical.
    // A trusted caller must bind this immutable index to the old revision.
    std::vector<Id> sparse_cone(const std::vector<Id>& seeds) const {
        const auto n=offsets_.size()-1;
        if(seeds.size()>n)throw std::invalid_argument("seed budget");
        for(Id v:seeds)if(v>=n)throw std::invalid_argument("seed target");
        std::set<Id> seen;
        std::vector<Id> work;
        for(Id v:seeds)if(seen.insert(v).second)work.push_back(v);
        for(std::size_t i=0;i<work.size();++i){
            const Id v=work[i];
            for(auto j=offsets_[v];j<offsets_[v+1];++j){
                const Id u=parents_[j];
                if(seen.insert(u).second)work.push_back(u);
            }
        }
        return {seen.begin(),seen.end()};
    }
    // Bind old graph by ownership rather than accepting a mismatched index.
    // This checked one-shot path includes validation and full row comparison.
    static Mask revision(const Rows& old,const Rows& next,Mask edits){
        validate(next);
        if(old.size()!=next.size()||edits.size()!=old.size())throw std::invalid_argument("revision size");
        for(auto b:edits)if(b>1)throw std::invalid_argument("seed value");
        ReverseIndex index(old);
        for(std::size_t i=0;i<old.size();++i)if(old[i]!=next[i])edits[i]=1;
        return index.cone(edits);
    }
};
static Mask oracle(const Rows& old,const Rows& next,Mask m){
    for(std::size_t i=0;i<m.size();++i)if(old[i]!=next[i])m[i]=1;
    for(bool changed=true;changed;){
        changed=false;
        for(std::size_t i=0;i<m.size();++i)if(!m[i]){
            for(const auto* row:{&old[i],&next[i]})for(Id v:*row)if(m[v]){m[i]=1;changed=true;}
        }
    }
    return m;
}
static Rows graph(unsigned bits){
    Rows r(3);unsigned k=0;
    for(Id i=0;i<3;++i)for(Id j=0;j<3;++j)if(i!=j&&(bits&(1u<<k++)))r[i].push_back(j);
    return r;
}
int main(){
    unsigned sparse_cases=0;
    for(unsigned a=0;a<64;++a){
        const auto rows=graph(a);ReverseIndex index(rows);
        // Every sequence of up to three valid seeds, including duplicates.
        for(unsigned len=0;len<=3;++len){
            unsigned count=1;for(unsigned i=0;i<len;++i)count*=3;
            for(unsigned code=0;code<count;++code){
                std::vector<Id> seeds;Mask dense(3);auto x=code;
                for(unsigned j=0;j<len;++j){const Id v=x%3;x/=3;seeds.push_back(v);dense[v]=1;}
                const auto expected=oracle(rows,rows,dense);
                std::vector<Id> ids;for(Id v=0;v<3;++v)if(expected[v])ids.push_back(v);
                assert(index.sparse_cone(seeds)==ids);++sparse_cases;
            }
        }
    }
    assert(sparse_cases==2560);
    unsigned cases=0;
    for(unsigned a=0;a<64;++a)for(unsigned b=0;b<64;++b)for(unsigned e=0;e<8;++e){
        const auto old=graph(a),next=graph(b);Mask edits(3);
        for(unsigned i=0;i<3;++i)edits[i]=(e>>i)&1;
        assert(ReverseIndex::revision(old,next,edits)==oracle(old,next,edits));++cases;
    }
    std::uint64_t seed=UINT64_C(0x37b39d17d21c34b1);
    auto rng=[&](){seed^=seed<<13;seed^=seed>>7;seed^=seed<<17;return seed;};
    for(unsigned trial=0;trial<1024;++trial){
        const Id n=1+trial%256;Rows old(n);
        for(Id i=0;i<n;++i)for(Id j=0;j<n;++j)if(rng()%97==0)old[i].push_back(j);
        auto next=old;Mask edits(n);edits[rng()%n]=1;
        for(unsigned k=0;k<4;++k){auto& row=next[rng()%n];const Id v=rng()%n;auto it=std::lower_bound(row.begin(),row.end(),v);if(it!=row.end()&&*it==v)row.erase(it);else row.insert(it,v);}
        assert(ReverseIndex::revision(old,next,edits)==oracle(old,next,edits));
    }
    constexpr Id n=1000000;Rows chain(n);
    // 1000 disconnected chains, each with 1000 nodes.
    for(Id i=0;i<n;++i)if(i%1000!=999)chain[i].push_back(i+1);
    ReverseIndex index(chain);Mask edits(n);edits[999]=1;
    auto m=index.cone(edits);assert(std::count(m.begin(),m.end(),1)==1000);
    edits[1999]=1;m=index.cone(edits);assert(std::count(m.begin(),m.end(),1)==2000);
    unsigned sparse_queries=0;
    std::uint64_t sparse_nodes=0;
    for(Id group=0;group<1000;++group){
        const Id last=group*1000+999;
        const auto ids=index.sparse_cone({last});
        assert(ids.size()==1000);
        for(Id j=0;j<1000;++j)assert(ids[j]==group*1000+j);
        sparse_nodes+=ids.size();++sparse_queries;
    }
    assert(index.sparse_cone({}).empty());
    assert(index.sparse_cone({1999,999,999}).size()==2000);
    try{index.sparse_cone({999,n});assert(false);}catch(const std::invalid_argument&){}
    try{ReverseIndex tiny(Rows{{}});tiny.sparse_cone({0,0});assert(false);}catch(const std::invalid_argument&){}
    assert(index.sparse_cone({999}).size()==1000);
    std::printf("SPARSE_CONE_PASS exhaustive=%u million_queries=%u returned=%llu\n",sparse_cases,sparse_queries,static_cast<unsigned long long>(sparse_nodes));
    for(const Rows& bad:{Rows{},Rows{{1}},Rows{{0,0}},Rows{{1,0},{}}}){
        try{ReverseIndex x(bad);assert(false);}catch(const std::invalid_argument&){}
    }
    try{index.cone(Mask{1});assert(false);}catch(const std::invalid_argument&){}
    try{ReverseIndex::revision(Rows{{}},Rows{{}},Mask{2});assert(false);}catch(const std::invalid_argument&){}
    std::printf("CSR_CONE_PASS exhaustive=%u seeded=1024 nodes=1000000 first=1000 second=2000\n",cases);
}
