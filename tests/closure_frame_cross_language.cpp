// Test-only bounded text adapter. No external input is used by the gate.
#include "../reference/closure_frame_certificate_producer.hpp"
#include "../reference/closure_frame_planner.hpp"
#include <iostream>
using namespace atto::closure_frame;
int main(){
 unsigned total=0;
 if(!(std::cin>>total)||total>10000)return 2;
 for(unsigned c=0;c<total;++c){
  unsigned n,v;std::uint64_t cap,align;
  if(!(std::cin>>n>>v>>cap>>align)||!n||n>32||!v||v>128)return 2;
  std::vector<Geometry> geo(n);
  for(auto& g:geo)if(!(std::cin>>g.size>>g.align))return 2;
  std::vector<std::vector<std::uint32_t>> edges(v);
  std::vector<Node> nodes;nodes.reserve(v);
  for(unsigned i=0;i<v;++i){
   unsigned op,cell,num;
   if(!(std::cin>>op>>cell>>num)||op>5||num>128)return 2;
   edges[i].resize(num);for(auto& j:edges[i])if(!(std::cin>>j))return 2;
   nodes.push_back({static_cast<Op>(op),cell,edges[i]});
  }
  const auto cert=derive_certificate(n,nodes);
  if(!cert){std::cout<<"INVALID\n";continue;}
  std::cout<<"CERT ";
  for(const auto& row:cert->masks)for(auto m:row)std::cout<<"0123456789abcdef"[m];
  auto layout=plan(cap,align,geo,nodes,cert->views());
  if(!layout){std::cout<<" REFUSED\n";continue;}
  std::cout<<" OK "<<layout->used;
  for(const auto& cell:layout->cells)std::cout<<' '<<cell.offset;
  std::cout<<'\n';
 }
}
