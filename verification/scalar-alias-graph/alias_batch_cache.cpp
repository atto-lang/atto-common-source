#include <array>
#include <cassert>
#include <cstdint>
#include <iostream>
using G=std::array<int,4>;
constexpr int N=4, Missing=-3, Cycle=-4;
int resolve(const G& g,int r){unsigned seen=0;while(r>=0){if(seen&(1u<<r))return Cycle;seen|=1u<<r;r=g[r];}return r;}
unsigned closure(const G& g,unsigned mask){for(int i=0;i<N;i++)for(int r=0;r<N;r++)if(g[r]>=0&&(mask&(1u<<g[r])))mask|=1u<<r;return mask;}
int main(){std::uint64_t graphs=0,batches=0,checks=0,changed=0,mutant=0,diag=0;
for(int encoded=0;encoded<2401;encoded++){G old{};int code=encoded;for(int &x:old){x=code%7-3;code/=7;}graphs++;G cached{};for(int r=0;r<N;r++)cached[r]=resolve(old,r);
for(int a=0;a<N;a++)for(int b=a+1;b<N;b++){unsigned affected=closure(old,(1u<<a)|(1u<<b));for(int x=-3;x<N;x++)for(int y=-3;y<N;y++){G next=old;next[a]=x;next[b]=y;batches++;for(int r=0;r<N;r++){int full=resolve(next,r);int inc=(affected&(1u<<r))?resolve(next,r):cached[r];assert(inc==full);checks++;changed+=full!=cached[r];mutant+=(r==a||r==b?full:cached[r])!=full;diag+=(cached[r]==Missing&&full==Cycle)||(cached[r]==Cycle&&full==Missing);}}}}
assert(graphs==2401 && batches==705894 && checks==2823576 && mutant>0 && diag>0);std::cout<<"graphs="<<graphs<<" batches="<<batches<<" checks="<<checks<<" changed="<<changed<<" mutant="<<mutant<<" diagnostic_transitions="<<diag<<'\n';}
