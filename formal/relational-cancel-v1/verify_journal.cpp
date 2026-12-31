#include "fixed_index.hpp"
#include <cassert>
#include <cstdio>
using namespace atto_reference;
using T=Table<4>;
int main(){
 constexpr std::array<Op,8> actions{{{Kind::insert,0,0,0},{Kind::insert,0,0,1},{Kind::insert,0,-1,-1},{Kind::update,0,0,1},{Kind::update,1,0,0},{Kind::erase,0,0,0},{Kind::erase,1,0,0},{static_cast<Kind>(255),0,0,0}}};
 std::size_t histories=0,commits=0,rejections=0,positions=0;
 // Compare complete states, including unused slots, against full-copy oracle.
 for(unsigned seed=0;seed<4;++seed)for(unsigned code=0;code<4096;++code){
  T a(12),b(12); std::array<Op,4> init{};
  for(unsigned i=0;i<seed;++i)init[i]={Kind::insert,0,0,static_cast<I>(i%2)};
  if(seed){assert(a.commit_journal(a.snapshot(),init.data(),seed)==Status::ok);assert(b.commit(b.snapshot(),init.data(),seed)==Status::ok);}
  unsigned z=code; std::array<Op,4> batch{};for(auto& o:batch){o=actions[z%8];z/=8;}
  auto old=a.inspect();auto token=a.snapshot();T::Cursor cursor;assert(a.open(token,0,-10,10,cursor)==Status::ok);
  auto sa=a.commit_journal(token,batch.data(),batch.size());auto sb=b.commit(b.snapshot(),batch.data(),batch.size());
  assert(sa==sb&&a.inspect()==b.inspect());
  if(sa==Status::ok){++commits;assert(a.next(cursor).status==Status::stale);}
  else{++rejections;assert(a.inspect()==old&&a.snapshot()==token);assert(a.next(cursor).status==(seed?Status::ok:Status::end));}
  ++histories;
 }
 // Fail at every position of an eight-operation batch, after repeated writes.
 for(unsigned fail=0;fail<8;++fail){T a;Op start{Kind::insert,0,0,1};assert(a.commit_journal(a.snapshot(),&start,1)==Status::ok);auto old=a.inspect();auto token=a.snapshot();std::array<Op,8> ops{};for(unsigned i=0;i<8;++i)ops[i]={Kind::update,0,0,static_cast<I>(i)};ops[fail]={Kind::erase,99,0,0};assert(a.commit_journal(token,ops.data(),ops.size())==Status::missing);assert(a.inspect()==old&&a.snapshot()==token);++positions;}
 // All eight entries usable; no extra undo entry needed at successful completion.
 T a;Op start{Kind::insert,0,0,0};assert(a.commit_journal(a.snapshot(),&start,1)==Status::ok);std::array<Op,8> ops{};for(unsigned i=0;i<8;++i)ops[i]={Kind::update,0,0,static_cast<I>(i)};assert(a.commit_journal(a.snapshot(),ops.data(),8)==Status::ok);assert(a.inspect().rows[0].value==7);
 std::printf("{\"histories\":%zu,\"commits\":%zu,\"rejections\":%zu,\"failure_positions\":%zu,\"full_journal_control\":1}\n",histories,commits,rejections,positions);
}
