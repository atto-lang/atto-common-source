#include "../reference/closure_frame_pair_certificate.hpp"
#include <array>
#include <cstdlib>
#include <iostream>
#include <vector>
#include <utility>
#include <limits>
using namespace atto::closure_frame;
static void require(bool b){if(!b)std::abort();}
using U=std::uint32_t;
using Edges=std::vector<U>;
struct N { Op op; U cell; Edges next; };
using Graph=std::vector<N>;
using Layout=std::array<Cell,3>;
using Cert=std::array<std::vector<std::uint8_t>,6>;
static std::vector<Node> view(const Graph& g){
 std::vector<Node> result;
 for(const auto& x:g)result.push_back({x.op,x.cell,x.next});
 return result;
}
static std::array<std::span<const std::uint8_t>,6> spans(const Cert& c){
 std::array<std::span<const std::uint8_t>,6> s{};
 for(std::size_t i=0;i<s.size();++i)s[i]=c[i];
 return s;
}
// Concrete independent interpreter with three booleans and byte occupancy.
// Project concrete reachable states, not the native verifier transfer.
static std::pair<bool,Cert> oracle(const Graph& g,const Layout& layout){
 Cert masks;for(auto& m:masks)m.assign(g.size(),0);
 std::vector<std::pair<U,std::array<bool,3>>> work{{0,{false,false,false}}};
 bool visited[128][8]{};
 auto occupied=[&](const std::array<bool,3>& l){
  bool bytes[4]{};
  for(U i=0;i<3;++i)if(l[i]){
   auto c=layout[i];for(auto b=c.offset;b<c.offset+c.size;++b){
    if(b>=4 || bytes[b])return false;
    bytes[b]=true;
   }
  }
  return true;
 };
 bool safe=true;
 for(std::size_t k=0;k<work.size();++k){
  auto [pc,l]=work[k];
  unsigned id=(l[0]?1u:0u)|(l[1]?2u:0u)|(l[2]?4u:0u);
  if(visited[pc][id])continue;
  visited[pc][id]=true;
  std::size_t slot=0;
  for(U i=0;i<3;++i)for(U j=i;j<3;++j){
   const unsigned state=(l[i]?1u:0u)|(j!=i && l[j]?2u:0u);
   masks[slot++][pc]|=static_cast<std::uint8_t>(1u<<state);
  }
  const auto& n=g[pc];auto next=l;bool valid=true;
  switch(n.op){
   case Op::begin:valid=!l[n.cell];next[n.cell]=true;break;
   case Op::use:valid=l[n.cell];break;
   case Op::drop:valid=l[n.cell];next[n.cell]=false;break;
   case Op::exit:case Op::suspend:valid=!l[0]&&!l[1]&&!l[2];break;
   case Op::nop:break;
  }
  if(!occupied(l)||!occupied(next)||!valid)safe=false;
  if(valid)for(auto j:n.next)work.push_back({j,next});
 }
 return {safe,masks};
}
int main(){
 const std::array<Layout,3> layouts{Layout{Cell{0,1,1},Cell{1,1,1},Cell{2,1,1}},
  Layout{Cell{0,1,1},Cell{0,2,2},Cell{0,1,1}},
  Layout{Cell{0,2,2},Cell{1,1,1},Cell{2,2,2}}};
 std::vector<N> ops{{Op::nop,0,{}},{Op::exit,0,{}},{Op::suspend,0,{}}};
 for(auto op:{Op::begin,Op::use,Op::drop})for(U i=0;i<3;++i)ops.push_back({op,i,{}});
 const std::vector<Edges> e2{{0},{1},{0,1}}, exit{{}};
 const std::array<std::array<Edges,3>,8> e3{{
  {{{1},{2},{2}}},{{{1,2},{2},{0}}},{{{0,1},{0,2},{1}}},{{{0,1,2},{0,1,2},{0,1,2}}},
  {{{0},{1},{2}}},{{{2},{0},{1}}},{{{1},{0,2},{2}}},{{{1,2},{1},{2}}}
 }};
 unsigned cases=0,accepted=0;
 auto check=[&](const Graph& g){
  const auto nodes=view(g);
  for(const auto& layout:layouts){
   auto [safe,cert]=oracle(g,layout);
   const auto s=spans(cert);
   require(verify({4,2,layout,nodes},s)==safe);
   ++cases;if(safe)++accepted;
  }
 };
 for(auto a:ops)for(auto b:ops)for(auto x:(a.op==Op::exit?exit:e2))for(auto y:(b.op==Op::exit?exit:e2)){
  a.next=x;b.next=y;check({a,b});
 }
 for(auto a:ops)for(auto b:ops)for(auto c:ops)for(const auto& e:e3){
  a.next=a.op==Op::exit?Edges{}:e[0];
  b.next=b.op==Op::exit?Edges{}:e[1];
  c.next=c.op==Op::exit?Edges{}:e[2];check({a,b,c});
 }
 require(cases==44940 && accepted==5604);
 Graph reuse{{Op::begin,0,{1}},{Op::drop,0,{2}},{Op::begin,1,{3}},
  {Op::drop,1,{4}},{Op::exit,0,{}}};
 auto [safe,cert]=oracle(reuse,layouts[1]);auto nodes=view(reuse);
 auto s=spans(cert);require(safe&&verify({4,2,layouts[1],nodes},s));
 auto broken=cert;broken[0][1]=0;require(!verify({4,2,layouts[1],nodes},spans(broken)));
 broken=cert;broken[0][0]=255;require(!verify({4,2,layouts[1],nodes},spans(broken)));
 require(!verify({4,3,layouts[1],nodes},s));
 auto bad=layouts[1];bad[0].align=0;require(!verify({4,2,bad,nodes},s));
 bad=layouts[1];bad[0]={std::numeric_limits<std::uint64_t>::max(),2,1};
 require(!verify({std::numeric_limits<std::uint64_t>::max(),2,bad,nodes},s));
 auto g=reuse;g[0].op=static_cast<Op>(255);auto v=view(g);require(!verify({4,2,layouts[1],v},s));
 g=reuse;g[0].next={1,1};v=view(g);require(!verify({4,2,layouts[1],v},s));
 g=reuse;g[0].cell=3;v=view(g);require(!verify({4,2,layouts[1],v},s));
 require(!verify({4,2,layouts[1],nodes},std::span(s).first(5)));
 std::cout<<"NATIVE_PAIR_CERTIFICATE_PASS cases="<<cases<<" accepted="<<accepted<<" rejected="<<cases-accepted<<" controls=8\n";
}
