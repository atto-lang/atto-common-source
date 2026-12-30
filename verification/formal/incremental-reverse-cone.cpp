#include <array>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <vector>
using U = uint32_t;
struct Graph { std::array<U,4> row{}, reach{}; };
Graph make(U g,unsigned n){Graph a;U m=(1u<<n)-1;for(unsigned i=0;i<n;i++){a.row[i]=(g>>(n*i))&m; a.reach[i]=a.row[i]|(1u<<i);}for(unsigned k=0;k<n;k++)for(unsigned i=0;i<n;i++)if(a.reach[i]&(1u<<k))a.reach[i]|=a.reach[k];return a;}
U cone(const Graph&g,U seed,unsigned n){U out=0;for(unsigned i=0;i<n;i++)if(g.reach[i]&seed)out|=1u<<i;return out;}
U fixed(const Graph&g,U dirty,unsigned n){U old;do{old=dirty;for(unsigned i=0;i<n;i++)if(g.row[i]&old)dirty|=1u<<i;}while(old!=dirty);return dirty;}
struct Stats{uint64_t transitions{}, cases{}, omitted_edge_seed_witnesses{}, unchanged{};};
void check(const Graph&a,const Graph&b,unsigned n,Stats&s){U owner=0;for(unsigned i=0;i<n;i++)if(a.row[i]!=b.row[i])owner|=1u<<i; ++s.transitions;for(U base=0;base<(1u<<n);base++){U dirty=owner|base;U old_cone=cone(a,dirty,n),new_cone=fixed(b,dirty,n);if(old_cone!=new_cone || old_cone!=fixed(a,dirty,n) || new_cone!=cone(b,dirty,n))std::abort();if(cone(a,base,n)!=new_cone)++s.omitted_edge_seed_witnesses;if(old_cone==0)++s.unchanged;++s.cases;}}
int main(){for(unsigned n:{3u,4u}){U count=1u<<(n*n);std::vector<Graph> gs;for(U g=0;g<count;g++)gs.push_back(make(g,n));Stats s;for(U a=0;a<count;a++){if(n==3){for(U b=0;b<count;b++)check(gs[a],gs[b],n,s);}else{for(unsigned e=0;e<n*n;e++)check(gs[a],gs[a^(1u<<e)],n,s);}}std::printf("n=%u transitions=%llu cases=%llu omitted_edge_seed_witnesses=%llu unchanged=%llu\n",n,(unsigned long long)s.transitions,(unsigned long long)s.cases,(unsigned long long)s.omitted_edge_seed_witnesses,(unsigned long long)s.unchanged);}}
