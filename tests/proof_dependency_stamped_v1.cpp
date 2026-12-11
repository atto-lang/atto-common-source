// MODEL_ONLY: reusable scratch exclusively borrowed for one immutable graph.
#include <algorithm>
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <stdexcept>
#include <vector>
using Id=std::uint32_t;
class Index {
    std::vector<std::size_t> offsets;
    std::vector<Id> parents;
    std::vector<std::uint32_t> marks;
    std::uint32_t epoch=0, limit;
public:
    explicit Index(const std::vector<std::vector<Id>>& rows,std::uint32_t max_epoch=UINT32_MAX):limit(max_epoch){
        if(rows.empty()||rows.size()>1000000||!limit)throw std::invalid_argument("capacity");
        offsets.resize(rows.size()+1);std::size_t edges=0;
        for(const auto& row:rows){
            if(row.size()>16000000-edges)throw std::invalid_argument("edge budget");
            edges+=row.size();
            for(std::size_t j=0;j<row.size();++j){
                if(row[j]>=rows.size()||(j&&row[j-1]>=row[j]))throw std::invalid_argument("edge");
                ++offsets[row[j]+1];
            }
        }
        for(std::size_t i=1;i<offsets.size();++i)offsets[i]+=offsets[i-1];
        parents.resize(edges);auto cursor=offsets;
        for(Id i=0;i<rows.size();++i)for(Id j:rows[i])parents[cursor[j]++]=i;
        marks.resize(rows.size());
    }
    // Validate all seeds before advancing. On allocation failure a consumed
    // epoch is never retried; partial marks cannot affect a later query.
    std::vector<Id> cone(const std::vector<Id>& seeds){
        if(seeds.size()>marks.size())throw std::invalid_argument("seed budget");
        for(Id v:seeds)if(v>=marks.size())throw std::invalid_argument("seed");
        if(seeds.empty())return {};
        if(epoch==limit){std::fill(marks.begin(),marks.end(),0);epoch=0;}
        ++epoch;std::vector<Id> work;
        auto visit=[&](Id v){if(marks[v]!=epoch){work.push_back(v);marks[v]=epoch;}};
        for(Id v:seeds)visit(v);
        for(std::size_t i=0;i<work.size();++i){const Id v=work[i];for(auto j=offsets[v];j<offsets[v+1];++j)visit(parents[j]);}
        std::sort(work.begin(),work.end());return work;
    }
};
static std::vector<Id> oracle(const std::vector<std::vector<Id>>& rows,const std::vector<Id>& seeds){
    std::vector<bool> m(rows.size());for(Id v:seeds)m[v]=true;
    bool change=true;while(change){change=false;for(Id i=0;i<rows.size();++i)if(!m[i])for(Id v:rows[i])if(m[v]){m[i]=true;change=true;break;}}
    std::vector<Id> out;for(Id i=0;i<m.size();++i)if(m[i])out.push_back(i);return out;
}
int main(){
    unsigned checks=0;
    for(unsigned bits=0;bits<512;++bits){
        std::vector<std::vector<Id>> rows(3);
        for(Id i=0;i<3;++i)for(Id j=0;j<3;++j)if(bits&(1u<<(3*i+j)))rows[i].push_back(j);
        for(auto limit:{1u,2u,3u,UINT32_MAX}){
            Index idx(rows,limit);
            for(unsigned round=0;round<8;++round)for(unsigned mask=0;mask<8;++mask){
                std::vector<Id> seeds;for(Id i=0;i<3;++i)if(mask&(1u<<i))seeds.push_back(i);
                assert(idx.cone(seeds)==oracle(rows,seeds));++checks;
                try{idx.cone({0,3});assert(false);}catch(const std::invalid_argument&){}
                assert(idx.cone(seeds)==oracle(rows,seeds));++checks;
            }
            assert(idx.cone({1,1})==oracle(rows,{1}));++checks;
        }
    }
    std::vector<std::vector<Id>> rows(1000000);for(Id i=0;i<rows.size();++i)if(i%1000!=999)rows[i].push_back(i+1);
    Index idx(rows);for(Id i=0;i<1000;++i){auto out=idx.cone({i*1000+999});assert(out.size()==1000);for(Id j=0;j<1000;++j)assert(out[j]==i*1000+j);}
    assert(idx.cone({}).empty());assert(idx.cone({999,1999,999}).size()==2000);
    std::printf("STAMP_CONE_PASS checks=%u million_queries=1000\n",checks);
}
