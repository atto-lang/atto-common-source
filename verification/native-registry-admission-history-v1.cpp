#include "PoolRetirementRegistryV1.hpp"
#include <array>
#include <atomic>
#include <future>
#include <iostream>
#include <algorithm>
using namespace atto::host;
using Registry=PoolRetirementRegistryV1;
struct Observation{const char* op;unsigned call=0,ret=0;bool ok=false;};
static void check(bool ok){if(!ok)throw std::runtime_error("observation invariant");}
int main(){
    std::array<int,4> order{0,1,2,3};
    unsigned count=0;
    do{
        Registry r(2,16,4,8);auto p=r.register_pool(1,8);auto h=r.begin_handler();
        std::array<Observation,4> obs{{{"register"},{"launch0"},{"launch1"},{"close"}}};
        std::array<std::unique_ptr<Registry::Work>,2> work;
        std::atomic<unsigned> tick{0};
        auto invoke=[&](int i){auto& o=obs[i];o.call=tick.fetch_add(1);
            try{if(i==0){r.register_pool(1,8);o.ok=true;}else if(i==3)o.ok=r.close();
            else{work[i-1]=r.launch(p,h);o.ok=true;}}catch(const std::logic_error&){o.ok=false;}
            o.ret=tick.fetch_add(1);
        };
        for(int i:order)invoke(i);
        auto s=r.snapshot();
        std::cout<<"{\"ops\":[";
        for(int i=0;i<4;i++){auto o=obs[i];if(i)std::cout<<",";std::cout<<"{\"op\":\""<<o.op<<"\",\"call\":"<<o.call<<",\"return\":"<<o.ret<<",\"ok\":"<<(o.ok?"true":"false")<<"}";}
        std::cout<<"],\"snapshot\":{\"closed\":"<<(s.closed?"true":"false")<<",\"registered\":"<<s.pools.size()<<",\"active\":"<<s.pools[0].leased<<",\"bytes\":"<<s.debt.used_bytes<<"}}\n";
        for(auto& w:work)if(w){w->run([](auto&){});check(!w->settle([](auto&,auto){}));}
        r.finish_handler(h);check(r.try_retire());++count;
    }while(std::next_permutation(order.begin(),order.end()));
    for(unsigned round=0;round<128;round++){
        Registry r(2,16,4,8);auto p=r.register_pool(1,8);auto h=r.begin_handler();
        std::array<Observation,4> obs{{{"register"},{"launch0"},{"launch1"},{"close"}}};
        std::array<std::unique_ptr<Registry::Work>,2> work;
        std::atomic<unsigned> tick{0};std::promise<void> go;auto gate=go.get_future().share();
        auto invoke=[&](int i){gate.wait();auto& o=obs[i];o.call=tick.fetch_add(1);
            try{if(i==0){r.register_pool(1,8);o.ok=true;}else if(i==3)o.ok=r.close();
            else{work[i-1]=r.launch(p,h);o.ok=true;}}catch(const std::logic_error&){o.ok=false;}
            o.ret=tick.fetch_add(1);
        };
        std::array<std::future<void>,4> f;
        for(int i=0;i<4;i++)f[i]=std::async(std::launch::async,invoke,i);
        go.set_value();for(auto& item:f)item.get();auto s=r.snapshot();
        std::cout<<"{\"ops\":[";
        for(int i=0;i<4;i++){auto o=obs[i];if(i)std::cout<<",";std::cout<<"{\"op\":\""<<o.op<<"\",\"call\":"<<o.call<<",\"return\":"<<o.ret<<",\"ok\":"<<(o.ok?"true":"false")<<"}";}
        std::cout<<"],\"snapshot\":{\"closed\":"<<(s.closed?"true":"false")<<",\"registered\":"<<s.pools.size()<<",\"active\":"<<s.pools[0].leased<<",\"bytes\":"<<s.debt.used_bytes<<"}}\n";
        for(auto& w:work)if(w){w->run([](auto&){});check(!w->settle([](auto&,auto){}));}
        r.finish_handler(h);check(r.try_retire());++count;
    }
    check(count==152);
}
