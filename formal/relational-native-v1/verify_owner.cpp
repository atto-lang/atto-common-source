#include "fixed_index.hpp"
#include <algorithm>
#include <array>
#include <cassert>
#include <cstdio>
#include <memory>
#include <thread>
#include <barrier>
#include <type_traits>
using namespace atto_reference;
using T=Table<4>;
static_assert(!std::is_constructible_v<T,I,I>);
static_assert(!std::is_copy_constructible_v<T> && !std::is_move_constructible_v<T>);
int main(){
 constexpr std::size_t threads=8, each=4096;
 std::array<I,threads*each> ids{};
 std::array<std::thread,threads> workers;
 std::barrier start(static_cast<std::ptrdiff_t>(threads));
 for(std::size_t i=0;i<threads;++i) workers[i]=std::thread([&,i]{
  start.arrive_and_wait();
  for(std::size_t j=0;j<each;++j){
   if(j%2){Table<3> t;ids[i*each+j]=t.snapshot().owner;}
   else {Table<4> t;ids[i*each+j]=t.snapshot().owner;}
  }
 });
 for(auto& t:workers)t.join();
 std::sort(ids.begin(),ids.end());
 assert(ids.front()>0);
 for(std::size_t i=1;i<ids.size();++i) assert(ids[i]==ids[i-1]+1);
 // Same address, same generation, different table incarnation.
 alignas(T) std::byte storage[sizeof(T)];
 T::Cursor survivor;
 auto* first=std::construct_at(reinterpret_cast<T*>(storage));
 Op op{Kind::insert,0,0,11};
 assert(first->commit(first->snapshot(),&op,1)==Status::ok);
 auto original=first->snapshot();
 assert(first->open(original,0,0,99,survivor)==Status::ok);
 std::destroy_at(first);
 for(int i=0;i<4096;++i){
  auto* current=std::construct_at(reinterpret_cast<T*>(storage));
  op.value=22;
  assert(current->commit(current->snapshot(),&op,1)==Status::ok);
  assert(current->snapshot().generation==original.generation);
  assert(current->snapshot().owner!=original.owner);
  assert(current->next(survivor).status==Status::stale);
  assert(current->query(original,0,0,99).status==Status::stale);
  assert(current->commit(original,&op,1)==Status::stale);
  std::destroy_at(current);
 }
 survivor.close();
 // Force concurrent saturation of the exact same issuance algorithm with a tiny cap.
 detail::OwnerSequence<7> sequence;
 std::array<I,threads*32> exhausted{};
 std::barrier gate(static_cast<std::ptrdiff_t>(threads));
 for(std::size_t i=0;i<threads;++i)workers[i]=std::thread([&,i]{
  gate.arrive_and_wait();
  for(std::size_t j=0;j<32;++j)exhausted[i*32+j]=sequence.issue();
 });
 for(auto& t:workers)t.join();
 std::sort(exhausted.begin(),exhausted.end());
 for(std::size_t i=0;i<exhausted.size()-7;++i)assert(exhausted[i]==0);
 for(std::size_t i=0;i<7;++i)assert(exhausted[exhausted.size()-7+i]==static_cast<I>(i+1));
 for(int i=0;i<1000;++i)assert(sequence.issue()==0);
 T invalid(-1);T::Cursor c;assert(invalid.snapshot().owner==0);
 assert(invalid.open(invalid.snapshot(),0,0,0,c)==Status::invalid);
 assert(invalid.commit(invalid.snapshot(),&op,1)==Status::invalid);
 assert(invalid.query(invalid.snapshot(),0,0,0).status==Status::invalid);
 std::printf("{\"concurrent_issued_ids\":%zu,\"same_address_incarnations\":4096,\"stale_rejections\":12288,\"saturation_attempts\":256,\"saturation_success\":7,\"saturation_rejections\":249,\"post_exhaustion_rejections\":1000,\"invalid_table_controls\":3}\n",ids.size());
}
