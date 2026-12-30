#include "../reference/closure_frame_certificate_producer.hpp"
#include <cstdlib>
#include <iostream>
using namespace atto::closure_frame;
static void require(bool b){if(!b)std::abort();}
using Edges=std::vector<std::uint32_t>;
struct N{Op op;std::uint32_t cell;Edges next;};
using Graph=std::vector<N>;
static std::vector<Node> view(const Graph& g){std::vector<Node> v;for(const auto& x:g)v.push_back({x.op,x.cell,x.next});return v;}
static std::optional<std::vector<std::vector<std::uint8_t>>> oracle(const Graph& g){
    // Full concrete 3-cell state, independently projected into masks.
    bool seen[128][8]{};
    std::vector<std::pair<unsigned,std::array<bool,3>>> q{{0,{false,false,false}}};
    std::vector<std::vector<std::uint8_t>> masks(6,std::vector<std::uint8_t>(g.size()));
    for(std::size_t k=0;k<q.size();++k){
        auto [u,live]=q[k];unsigned id=(live[0]?1:0)|(live[1]?2:0)|(live[2]?4:0);
        if(seen[u][id])continue;
        seen[u][id]=true;
        unsigned m=0;for(unsigned i=0;i<3;++i)for(unsigned j=i;j<3;++j)
            masks[m++][u]|=static_cast<std::uint8_t>(1u<<((live[i]?1:0)|(i!=j&&live[j]?2:0)));
        auto n=g[u];
        switch(n.op){
        case Op::begin:if(live[n.cell])return std::nullopt;live[n.cell]=true;break;
        case Op::use:if(!live[n.cell])return std::nullopt;break;
        case Op::drop:if(!live[n.cell])return std::nullopt;live[n.cell]=false;break;
        case Op::exit:case Op::suspend:if(live[0]||live[1]||live[2])return std::nullopt;break;
        case Op::nop:break;
        }
        for(auto j:n.next)q.push_back({j,live});
    }
    return masks;
}
int main(){
    std::vector<N> ops{{Op::nop,0,{}},{Op::exit,0,{}},{Op::suspend,0,{}}};
    for(auto op:{Op::begin,Op::use,Op::drop})for(unsigned i=0;i<3;++i)ops.push_back({op,i,{}});
    const std::vector<Edges> e2{{0},{1},{0,1}}, exit{{}};
    const std::array<std::array<Edges,3>,8> e3{{
      {{{1},{2},{2}}},{{{1,2},{2},{0}}},{{{0,1},{0,2},{1}}},{{{0,1,2},{0,1,2},{0,1,2}}},
      {{{0},{1},{2}}},{{{2},{0},{1}}},{{{1},{0,2},{2}}},{{{1,2},{1},{2}}}
    }};
    unsigned cases=0,accepted=0;
    auto check=[&](const Graph& g){
        auto nodes=view(g);auto a=derive_certificate(3,nodes);auto b=oracle(g);
        require(bool(a)==bool(b));++cases;
        if(a){require(a->masks==*b);++accepted;}
    };
    for(auto a:ops)for(auto b:ops)for(auto x:(a.op==Op::exit?exit:e2))for(auto y:(b.op==Op::exit?exit:e2)){
        a.next=x;b.next=y;check({a,b});
    }
    for(auto a:ops)for(auto b:ops)for(auto c:ops)for(const auto& e:e3){
        a.next=a.op==Op::exit?Edges{}:e[0];b.next=b.op==Op::exit?Edges{}:e[1];c.next=c.op==Op::exit?Edges{}:e[2];check({a,b,c});
    }
    require(cases==14980&&accepted>0&&accepted<cases);
    const std::array<Node,1> end{{{Op::exit,0,{}}}};
    require(bool(derive_certificate(32,end)));
    require(!derive_certificate(0,end));require(!derive_certificate(33,end));require(!derive_certificate(1,{}));
    const std::array<std::uint32_t,2> duplicate{0,0};
    const std::array<Node,1> bad{{{Op::nop,0,duplicate}}};require(!derive_certificate(1,bad));
    const std::array<Node,1> unknown{{{static_cast<Op>(255),0,{}}}};require(!derive_certificate(1,unknown));
    std::cout<<"NATIVE_CERTIFICATE_PRODUCER_PASS cases="<<cases<<" accepted="<<accepted<<" refused="<<cases-accepted<<" controls=5\n";
}
