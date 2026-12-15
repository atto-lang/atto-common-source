// Pinned Forge byte arena. Adapter supplies typed fields and smaller quota
// by occupying actual slots. No guest lowering or token encoding claim.
#include "runtime/actor_arena.hpp"
#include <array>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <memory>
#include <optional>
#include <stdexcept>
using oresforge::runtime::ActorArena;
using Bytes=std::array<std::byte,32>;
struct Reference { ActorArena::Handle handle; std::uint32_t type; };
struct Heap {
    ActorArena arena;
    std::uint64_t actor;
    bool closed=false;
    Heap(std::uint64_t a,std::size_t capacity):arena(a,1),actor(a){
        auto turn=arena.begin_turn(a,1);
        for(std::size_t i=capacity;i<ActorArena::Slots;++i)
            (void)arena.allocate(turn,1);
        arena.end_turn(turn);
    }
};
int main(){
    std::array<std::unique_ptr<Heap>,4> heaps;
    for(std::size_t h=0;h<heaps.size();++h)
        heaps[h]=std::make_unique<Heap>(h==1?10:9,h==3?1:2);
    const std::array<std::uint64_t,3> actors{9,10,9}, incarnations{1,1,2};
    std::array<std::optional<Reference>,128> refs{};
    char op;std::size_t h,c,reg;std::uint32_t type;std::int64_t offset,value;
    while(std::cin>>op>>h){
        auto& heap=*heaps.at(h);
        if(op=='C'){heap.arena.retire();heap.closed=true;std::cout<<"1\n";continue;}
        if(!(std::cin>>c>>type))throw std::runtime_error("input");
        const bool field=op=='R'||op=='W';
        if(field){if(!(std::cin>>offset))throw std::runtime_error("offset");}
        else offset=0;
        if(!(std::cin>>reg))throw std::runtime_error("register");
        if(op=='W'&&!(std::cin>>value))throw std::runtime_error("value");
        auto& ref=refs.at(reg);
        std::optional<ActorArena::Turn> turn;
        std::string result=op=='R'?"0 0":"0";
        try{
            turn=heap.arena.begin_turn(actors.at(c),incarnations.at(c));
            if(op=='A'){
                ref.reset();
                if(type!=0){ref=Reference{heap.arena.allocate(*turn,32),type};result="1";}
            }else if(ref&&type!=0&&ref->type==type){
                if(op=='F'){heap.arena.drop(*turn,ref->handle);result="1";}
                else if(field&&offset>=0&&offset<=24&&offset%8==0){
                    Bytes bytes{};
                    heap.arena.read(*turn,ref->handle,bytes);
                    if(op=='R'){
                        std::memcpy(&value,bytes.data()+offset,sizeof(value));
                        result="1 "+std::to_string(value);
                    }else{
                        std::memcpy(bytes.data()+offset,&value,sizeof(value));
                        heap.arena.write(*turn,ref->handle,bytes);result="1";
                    }
                }
            }
        }catch(const std::logic_error&){if(op=='A')ref.reset();}
        if(turn)heap.arena.end_turn(*turn);
        std::cout<<result<<'\n';
    }
    if(!std::cin.eof())throw std::runtime_error("input termination");
    for(auto& heap:heaps)heap->arena.retire();
    // Direct substrate controls independent of normalized transcript.
    ActorArena arena(9,1);
    auto t=arena.begin_turn(9,1);
    auto p=arena.allocate(t,32);
    auto s=arena.scratch_alloc(t,32);
    Bytes bytes{};bytes.fill(std::byte{42});
    arena.write(t,p,bytes);arena.scratch_write(t,s,bytes);
    arena.end_turn(t);
    auto next=arena.begin_turn(9,1);
    Bytes out{};arena.read(next,p,out);
    if(out!=bytes)throw std::runtime_error("persistent turn lifetime");
    bool stale=false;try{arena.scratch_read(next,s,out);}catch(const std::logic_error&){stale=true;}
    if(!stale)throw std::runtime_error("scratch retirement");
    auto fresh=arena.scratch_alloc(next,32);arena.scratch_read(next,fresh,out);
    if(out!=Bytes{})throw std::runtime_error("scratch zeroization");
    arena.drop(next,p);arena.end_turn(next);arena.retire();
    std::cerr<<"FORGE_SCRATCH_LIFETIME_CONTROLS_PASS 3\n";
}
