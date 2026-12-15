#include "../reference/closure_frame_planner.hpp"
#include <cstdlib>
#include <iostream>
#include <utility>
using namespace atto::closure_frame;
static void require(bool b){if(!b)std::abort();}
using Interval=std::pair<int,int>;
struct Graph {
 std::vector<std::uint32_t> edges;
 std::vector<Node> nodes;
 std::vector<std::vector<std::uint8_t>> masks;
 std::vector<std::span<const std::uint8_t>> spans;
 explicit Graph(const std::array<Interval,3>& intervals){
  std::vector<std::pair<Op,std::uint32_t>> ops;
  for(int t=0;t<=3;++t){
   for(std::uint32_t i=0;i<3;++i)if(intervals[i].second==t)ops.push_back({Op::drop,i});
   for(std::uint32_t i=0;i<3;++i)if(intervals[i].first==t)ops.push_back({Op::begin,i});
  }
  ops.push_back({Op::exit,0});edges.resize(ops.size());
  for(std::size_t i=0;i<ops.size();++i){
   edges[i]=static_cast<std::uint32_t>(i+1);
   nodes.push_back({ops[i].first,ops[i].second,i+1<ops.size()?std::span<const std::uint32_t>(&edges[i],1):std::span<const std::uint32_t>()});
  }
  masks.assign(6,std::vector<std::uint8_t>(nodes.size()));
  bool live[3]{};
  for(std::size_t u=0;u<nodes.size();++u){
   std::size_t k=0;for(int i=0;i<3;++i)for(int j=i;j<3;++j){
    auto state=(live[i]?1u:0u)|(i!=j&&live[j]?2u:0u);
    masks[k++][u]=static_cast<std::uint8_t>(1u<<state);
   }
   if(nodes[u].op==Op::begin)live[nodes[u].cell]=true;
   if(nodes[u].op==Op::drop)live[nodes[u].cell]=false;
  }
  for(const auto& m:masks)spans.emplace_back(m);
 }
 Graph(const Graph&)=delete;Graph& operator=(const Graph&)=delete;
};
int main(){
 const std::array<Geometry,5> shapes{{{1,1},{2,1},{2,2},{3,1},{4,4}}};
 std::vector<Interval> intervals;for(int a=0;a<3;++a)for(int z=a+1;z<=3;++z)intervals.emplace_back(a,z);
 unsigned cases=0,accepted=0,refused=0,reused=0;
 for(auto a:intervals)for(auto b:intervals)for(auto c:intervals){
  const std::array<Interval,3> iv{a,b,c};Graph g(iv);
  for(auto x:shapes)for(auto y:shapes)for(auto z:shapes){
   const std::array<Geometry,3> geom{x,y,z};
   for(std::uint64_t cap:{16,4}){
    auto p=plan(cap,4,geom,g.nodes,g.spans);++cases;
    if(!p){require(cap==4);++refused;continue;}
    ++accepted;
    require(verify({cap,4,p->cells,g.nodes},g.spans));
    auto repeat=plan(cap,4,geom,g.nodes,g.spans);require(bool(repeat)&&repeat->used==p->used);
    std::uint64_t high=0;
    for(std::size_t i=0;i<3;++i){
     auto v=p->cells[i],r=repeat->cells[i];
     require(v.offset==r.offset&&v.size==r.size&&v.align==r.align);
     require(v.size==geom[i].size&&v.align==geom[i].align&&v.offset%v.align==0&&v.offset+v.size<=cap);
     high=std::max(high,v.offset+v.size);
    }
    require(p->used==high);
    for(int time=0;time<3;++time){
     bool bytes[16]{};
     for(std::size_t i=0;i<3;++i)if(iv[i].first<=time&&time<iv[i].second){
      auto v=p->cells[i];for(auto k=v.offset;k<v.offset+v.size;++k){require(!bytes[k]);bytes[k]=true;}
     }
    }
    if(cap==16&&p->used<x.size+y.size+z.size)++reused;
   }
  }
 }
 require(cases==54000&&accepted==33324&&refused==20676&&reused==14142);
 Graph g({Interval{0,1},Interval{1,2},Interval{2,3}});
 const std::array<Geometry,3> same{{{4,4},{4,4},{4,4}}};
 auto p=plan(4,4,same,g.nodes,g.spans);require(p&&p->used==4);
 require(std::all_of(p->cells.begin(),p->cells.end(),[](auto x){return x.offset==0;}));
 require(!plan(4,3,same,g.nodes,g.spans));
 require(!plan(4,4,std::span(same).first(2),g.nodes,g.spans));
 auto invalid=same;invalid[0].size=0;require(!plan(4,4,invalid,g.nodes,g.spans));
 invalid=same;invalid[0].align=8;require(!plan(4,4,invalid,g.nodes,g.spans));
 auto malformed=g.masks;malformed[0][0]=0;auto spans=g.spans;spans[0]=malformed[0];
 require(!plan(4,4,same,g.nodes,spans));
 const auto max=std::numeric_limits<std::uint64_t>::max();
 require(!align_up(max,2));require(align_up(max,1)==max);
 std::cout<<"NATIVE_MIXED_FRAME_PASS cases="<<cases<<" accepted="<<accepted<<" refused="<<refused<<" reused="<<reused<<" controls=7\n";
}
