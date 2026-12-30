// Actual pinned LLVM host adapter. No guest source/compiler lowering.
#include "oreslang/runtime/ActorRef32Heap.hpp"
#include <array>
#include <cstdint>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <vector>
using namespace oreslang::runtime::vm;
int main() {
    const std::array<ActorHeapOwner,3> owners{{{7,9,1},{7,10,1},{7,9,2}}};
    std::vector<std::uint8_t> cage(32768,0);
    std::array<std::unique_ptr<ActorRef32Heap>,4> heaps;
    for(std::size_t h=0;h<heaps.size();++h)
        heaps[h]=std::make_unique<ActorRef32Heap>(owners[h==1?1:0],cage.data(),1024+8192*static_cast<std::uint32_t>(h),4096,h==3?1:2);
    std::array<TrustedActorRef32,128> refs{};
    char op;
    std::size_t h,c,reg;
    std::uint32_t type;
    std::int64_t offset,value;
    while(std::cin>>op>>h){
        auto& heap=*heaps.at(h);
        if(op=='C'){std::cout<<(heap.close_after_quiescence()?1:0)<<'\n';continue;}
        if(!(std::cin>>c>>type))throw std::runtime_error("input");
        if(op=='R'||op=='W'){if(!(std::cin>>offset))throw std::runtime_error("offset");}
        else offset=0;
        if(!(std::cin>>reg))throw std::runtime_error("register");
        auto& ref=refs.at(reg);
        const auto caller=owners.at(c);
        switch(op){
            case 'A':
                ref=heap.allocate(caller,32,8,type);std::cout<<ref.guest_token()<<'\n';break;
            case 'R':
                value=123; // failed read must clear output, including wrapped negative displacement
                if(heap.read_i64(ref,caller,type,static_cast<std::uint32_t>(offset),value))std::cout<<"1 "<<value<<'\n';
                else {if(value!=0)throw std::runtime_error("failed read output not cleared");std::cout<<"0 0\n";}
                break;
            case 'W':
                if(!(std::cin>>value))throw std::runtime_error("write");
                std::cout<<(heap.write_i64(ref,caller,type,static_cast<std::uint32_t>(offset),value)?1:0)<<'\n';
                break;
            case 'F':
                std::cout<<(heap.release(ref,caller,type)?1:0)<<'\n';break;
            default:throw std::runtime_error("unknown operation");
        }
    }
    if(!std::cin.eof())throw std::runtime_error("truncated input");
}
