#include <array>
#include <cstdint>
#include <cassert>
#include <iostream>
using G=std::array<int,5>;
constexpr int N=5, INT=-1, BOOL=-2, MISSING=-3, CYCLE=-4;
int resolve(const G& g,int r){unsigned seen=0;while(r>=0){if(seen&(1u<<r))return CYCLE;seen|=1u<<r;r=g[r];}return r;}
unsigned reverse(const G& g,int s){unsigned mask=1u<<s;for(int i=0;i<N;i++)for(int r=0;r<N;r++)if(g[r]>=0&&(mask&(1u<<g[r])))mask|=1u<<r;return mask;}
int main(){std::uint64_t graphs=0,edits=0,checks=0,changed=0,stale=0,diagnostic=0,cycleIntroduced=0,cycleRemoved=0;
for(int encoded=0;encoded<32768;encoded++){G old{};int code=encoded;for(int &x:old){x=code%8-3;code/=8;}graphs++;G cached{};for(int r=0;r<N;r++)cached[r]=resolve(old,r);
for(int s=0;s<N;s++){auto affected=reverse(old,s);for(int target=-3;target<N;target++){G next=old;next[s]=target;edits++;for(int r=0;r<N;r++){int full=resolve(next,r);int incremental=(affected&(1u<<r))?resolve(next,r):cached[r];assert(incremental==full);checks++;changed+=full!=cached[r];stale+=(r==s?full:cached[r])!=full;diagnostic+=(cached[r]==MISSING&&full==CYCLE)||(cached[r]==CYCLE&&full==MISSING);cycleIntroduced+=cached[r]!=CYCLE&&full==CYCLE;cycleRemoved+=cached[r]==CYCLE&&full!=CYCLE;}}}}
assert(graphs==32768 && edits==1310720 && checks==6553600 && stale>0 && diagnostic>0);std::cout<<"graphs="<<graphs<<" edits="<<edits<<" checks="<<checks<<" changed="<<changed<<" stale_mutant="<<stale<<" diagnostic_transitions="<<diagnostic<<" cycle_introduced="<<cycleIntroduced<<" cycle_removed="<<cycleRemoved<<'\n';}
