#include "fixed_index.hpp"
#include <algorithm>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <new>
#include <type_traits>
#include <utility>
using namespace atto_reference;
static std::size_t allocations=0;
void* operator new(std::size_t n){++allocations;if(auto p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete(void* p) noexcept{std::free(p);}
void operator delete(void* p,std::size_t) noexcept{std::free(p);}
void operator delete[](void* p) noexcept{std::free(p);}
void operator delete[](void* p,std::size_t) noexcept{std::free(p);}
using T=Table<4>;
static_assert(!std::is_copy_constructible_v<T::Cursor> && !std::is_copy_assignable_v<T::Cursor> && !std::is_move_assignable_v<T::Cursor>);
static_assert(std::is_nothrow_move_constructible_v<T::Cursor>);
constexpr I min=std::numeric_limits<I>::min(),max=max_id;
int main(){
 constexpr std::array<I,5> vals{min,-1,0,1,max};
 constexpr std::array<std::pair<I,I>,6> keys{{{min,max},{0,min},{0,0},{0,0},{0,max},{max,min}}};
 std::size_t tables=0,queries=0,steps=0,checks=0,controls=0;

 for(int a=0;a<6;++a)for(int b=0;b<6;++b)for(int c=0;c<6;++c)for(int d=0;d<6;++d){
  T t;std::array<Op,4> ops{};std::array<Key,4> rows{};int ids[]{a,b,c,d};
  for(int i=0;i<4;++i){auto [p,k]=keys[ids[i]];ops[i]={Kind::insert,0,p,k};rows[i]={p,k,i};}
  assert(t.commit(t.snapshot(),ops.data(),4)==Status::ok);++tables;
  for(I p:{min,I(0),max})for(I lo:vals)for(I hi:vals){
   std::array<Key,4> want{};std::size_t n=0;
   // Independent rank oracle, no binary search or sorting implementation.
   auto matches=[&](Key k){return k.prefix==p&&lo<=k.value&&k.value<=hi;};
   for(auto k:rows)if(matches(k)){
    std::size_t rank=0;
    for(auto x:rows)if(matches(x)&&(x.value<k.value||(x.value==k.value&&x.id<k.id)))++rank;
    assert(rank<want.size());want[rank]=k;++n;
   }
   auto before=allocations;T::Cursor cursor;assert(t.open(t.snapshot(),p,lo,hi,cursor)==Status::ok);++checks;
   for(std::size_t i=0;i<n;++i){auto r=t.next(cursor);assert(r.status==Status::ok&&r.key==want[i]);++steps;++checks;}
   assert(t.next(cursor).status==Status::end);assert(t.next(cursor).status==Status::end);checks+=2;
   cursor.close();assert(t.next(cursor).status==Status::closed);++checks;assert(allocations==before);++queries;
  }
 }
 T t,u;Op first[]{ {Kind::insert,0,0,1},{Kind::insert,0,0,1}};
 assert(t.commit(t.snapshot(),first,2)==Status::ok);auto token=t.snapshot();T::Cursor c;
 assert(t.open(token,0,min,max,c)==Status::ok);assert(t.open(token,0,min,max,c)==Status::invalid);++controls;
 assert(u.next(c).status==Status::stale);assert(t.next(c).key.id==0);++controls;
 T::Cursor moved(std::move(c));assert(t.next(c).status==Status::closed);++controls;
 Op bad[]{ {Kind::update,1,0,9},{Kind::erase,99,0,0}};assert(t.commit(token,bad,2)==Status::missing);assert(t.next(moved).key.id==1);++controls;
 assert(t.next(moved).status==Status::end);Op change{Kind::update,1,0,2};assert(t.commit(token,&change,1)==Status::ok);assert(t.next(moved).status==Status::stale);++controls;
 moved.close();assert(t.open(token,0,min,max,moved)==Status::stale);assert(t.next(moved).status==Status::closed);++controls;
 // Table destruction leaves no pointer inside a surviving cursor. New incarnation is assigned a fresh owner ID.
 T::Cursor survivor;{T ephemeral;assert(ephemeral.open(ephemeral.snapshot(),0,min,max,survivor)==Status::ok);} T replacement;assert(replacement.next(survivor).status==Status::stale);++controls;
 T invalid(-1);T::Cursor x;assert(invalid.open(invalid.snapshot(),0,min,max,x)==Status::invalid);++controls;
 assert(sizeof(T::Cursor)<=48);
 std::printf("{\"tables\":%zu,\"queries\":%zu,\"yielded_rows\":%zu,\"allocation_monitored_calls\":%zu,\"controls\":%zu,\"cursor_bytes\":%zu}\n",tables,queries,steps,checks,controls,sizeof(T::Cursor));
}
