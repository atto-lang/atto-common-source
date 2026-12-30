#include "PoolRetirementRegistryV1.hpp"
#include <algorithm>
#include <array>
#include <atomic>
#include <future>
#include <iostream>
using namespace atto::host;
using Registry=PoolRetirementRegistryV1;
struct Observation{const char* name;unsigned call=0,ret=0;bool ok=false;};
static void check(bool ok){if(!ok)throw std::runtime_error("settlement history invariant");}
static void observe(const std::array<int,4>* order){
    Registry r(1,8,4,8);auto p=r.register_pool(1,8);auto h=r.begin_handler();
    auto work=r.launch(p,h);
    check(work->request_cancel()&&!work->request_cancel());
    check(r.snapshot().debt.used_bytes==8);
    work->run([](auto& b){b[0]=42;});
    std::array<Observation,4> obs{{{"close"},{"finish"},{"settle"},{"retire"}}};
    std::atomic<unsigned> tick{0};
    auto invoke=[&](int i){
        auto& o=obs[i];o.call=tick.fetch_add(1);
        if(i==0)o.ok=r.close();
        else if(i==1){r.finish_handler(h);o.ok=true;}
        else if(i==2){check(!work->settle([](auto& b,auto e){check(!e&&b[0]==42);}));o.ok=true;}
        else o.ok=r.try_retire();
        o.ret=tick.fetch_add(1);
    };
    if(order){for(int i:*order)invoke(i);}
    else{
        std::promise<void> start;auto gate=start.get_future().share();
        std::array<std::future<void>,4> f;
        for(int i=0;i<4;i++)f[i]=std::async(std::launch::async,[&,i]{gate.wait();invoke(i);});
        start.set_value();for(auto& item:f)item.get();
    }
    auto s=r.snapshot();
    std::cout<<"{\"ops\":[";
    for(int i=0;i<4;i++){const auto& o=obs[i];if(i)std::cout<<",";std::cout<<"{\"op\":\""<<o.name<<"\",\"call\":"<<o.call<<",\"return\":"<<o.ret<<",\"ok\":"<<(o.ok?"true":"false")<<"}";}
    std::cout<<"],\"snapshot\":{\"closed\":"<<(s.closed?"true":"false")<<",\"handlers\":"<<s.debt.handlers<<",\"work\":"<<s.pools[0].leased<<",\"ioBytes\":"<<s.debt.used_bytes<<",\"storageBytes\":"<<s.pools[0].storage_bytes<<",\"retired\":"<<(s.retired?"true":"false")<<"}}\n";
    check(r.try_retire());
}
int main(){
    std::array<int,4> order{0,1,2,3};
    unsigned count=0;
    do{observe(&order);++count;}while(std::next_permutation(order.begin(),order.end()));
    for(unsigned round=0;round<128;round++){observe(nullptr);++count;}
    check(count==152);
}
