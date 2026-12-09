#include <array>
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <stdexcept>
using Rows = std::array<std::uint64_t, 64>;
static std::uint64_t mask_for(unsigned n) {
    if (n == 0 || n > 64) throw std::invalid_argument("node count");
    return n == 64 ? UINT64_MAX : (UINT64_C(1) << n) - 1;
}
static std::uint64_t invalidated(unsigned n, const Rows& old, const Rows& next,
                                 std::uint64_t changed) {
    const auto valid = mask_for(n);
    if (changed & ~valid) throw std::invalid_argument("changed mask");
    Rows reverse{};
    for (unsigned i=0;i<n;++i) {
        if ((old[i]|next[i]) & ~valid) throw std::invalid_argument("edge target");
        if (old[i]!=next[i]) changed |= UINT64_C(1)<<i;
        auto edges=old[i];
        while(edges){
            const auto j=static_cast<unsigned>(__builtin_ctzll(edges));
            edges &= edges-1;
            reverse[j] |= UINT64_C(1)<<i;
        }
    }
    auto seen=changed, pending=changed;
    while (pending) {
        const auto j=static_cast<unsigned>(__builtin_ctzll(pending));
        pending &= pending-1;
        const auto fresh=reverse[j]&~seen;
        seen|=fresh;pending|=fresh;
    }
    return seen;
}
static Rows graph(unsigned bits) {
    Rows r{};
    unsigned k=0;
    for (unsigned i=0;i<3;++i) for (unsigned j=0;j<3;++j)
        if(i!=j && (bits & (1u<<k++))) r[i]|=UINT64_C(1)<<j;
    return r;
}
static Rows closure(Rows r,unsigned n) {
    for(unsigned i=0;i<n;++i) r[i]|=UINT64_C(1)<<i;
    for(unsigned k=0;k<n;++k) for(unsigned i=0;i<n;++i)
        if(r[i]&(UINT64_C(1)<<k)) r[i]|=r[k];
    return r;
}
int main(){
    unsigned cases=0,invalid=0,old_only_false=0,omit_edges_false=0;
    for(unsigned a=0;a<64;++a) for(unsigned b=0;b<64;++b){
        const auto old=graph(a),next=graph(b),old_reach=closure(old,3),new_reach=closure(next,3);
        for(unsigned edit=0;edit<8;++edit){
            std::uint64_t seeds=edit,expected=0,omit=0;
            for(unsigned i=0;i<3;++i) if(old[i]!=next[i]) seeds|=UINT64_C(1)<<i;
            for(unsigned i=0;i<3;++i){
                if((old_reach[i]|new_reach[i])&seeds) expected|=UINT64_C(1)<<i;
                if((old_reach[i]|new_reach[i])&edit) omit|=UINT64_C(1)<<i;
            }
            const auto actual=invalidated(3,old,next,edit);
            assert(actual==expected);
            std::uint64_t old_only=0;
            for(unsigned i=0;i<3;++i) if(old_reach[i]&edit) old_only|=UINT64_C(1)<<i;
            if(old_only!=expected)++old_only_false;
            if(omit!=expected)++omit_edges_false;
            invalid+=__builtin_popcountll(actual);++cases;
        }
    }
    Rows r{};for(unsigned i=0;i<63;++i)r[i]=UINT64_C(1)<<(i+1);
    r[63]=1;assert(invalidated(64,r,r,UINT64_C(1)<<63)==UINT64_MAX);
    Rows bad{};bad[0]=8;try{invalidated(3,bad,bad,0);assert(false);}catch(const std::invalid_argument&){}
    try{invalidated(3,r,r,8);assert(false);}catch(const std::invalid_argument&){}
    assert(old_only_false&&omit_edges_false);
    std::printf("PROOF_CONE_PASS cases=%u invalidated=%u old_only_mismatch=%u omit_edges_mismatch=%u\n",cases,invalid,old_only_false,omit_edges_false);
    std::uint64_t seed=UINT64_C(0x37b39d17d21c34b1);
    auto rng=[&](){seed^=seed<<13;seed^=seed>>7;seed^=seed<<17;return seed;};
    unsigned retained=0,changed_rows=0;
    for(unsigned trial=0;trial<4096;++trial){
        const unsigned n=1+trial%64;
        Rows old{},next{},joined{};
        // Sparse disconnected graphs, with occasional dense recursive regions.
        for(unsigned i=0;i<n;++i)for(unsigned j=0;j<n;++j)
            if(rng()%((trial%4==0)?3:31)==0)old[i]|=UINT64_C(1)<<j;
        next=old;
        auto edits=UINT64_C(1)<<(rng()%n);
        for(unsigned k=0;k<trial%5;++k){
            const auto i=rng()%n,j=rng()%n;
            next[i]^=UINT64_C(1)<<j;
        }
        auto seeds=edits;
        for(unsigned i=0;i<n;++i){
            joined[i]=old[i]|next[i];
            if(old[i]!=next[i]){seeds|=UINT64_C(1)<<i;++changed_rows;}
        }
        const auto reach=closure(joined,n);
        std::uint64_t expected=0;
        for(unsigned i=0;i<n;++i)if(reach[i]&seeds)expected|=UINT64_C(1)<<i;
        const auto actual=invalidated(n,old,next,edits);
        assert(actual==expected);
        retained+=n-__builtin_popcountll(actual);
    }
    assert(retained&&changed_rows);
    std::printf("PROOF_CONE_WIDE_PASS trials=4096 retained=%u changed_rows=%u\n",retained,changed_rows);
}
