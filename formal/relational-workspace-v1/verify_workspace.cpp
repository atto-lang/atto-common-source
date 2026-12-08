#include "fixed_index.hpp"
#include <cassert>
#include <cstdio>
#include <memory>
#include <type_traits>
using namespace atto_reference;
using T=Table<64>;
static_assert(!std::is_copy_constructible_v<T::Workspace> && !std::is_move_constructible_v<T::Workspace>);
int main(){
 T t,u; T::Workspace ws(t), foreign(u); Op add{Kind::insert,0,0,1};
 auto tok=t.snapshot(); auto before=t.inspect();
 assert(t.commit_with_workspace(tok,&add,1,foreign)==Status::stale); assert(t.inspect()==before);
 assert(t.commit_with_workspace(tok,&add,1,ws)==Status::ok);
 assert(t.commit_with_workspace(tok,&add,1,ws)==Status::stale);
 std::size_t rolled=0, retries=0;
 for(int i=0;i<4096;++i){
  auto cur=t.snapshot(); auto old=t.inspect();
  Op bad[]={{Kind::update,0,0,999},{Kind::insert,0,0,999},{Kind::erase,999999,0,0}};
  assert(t.commit_with_workspace(cur,bad,3,ws)==Status::missing);
  assert(t.inspect()==old&&t.snapshot()==cur); ++rolled;
  Op good{Kind::update,0,0,i}; assert(t.commit_with_workspace(cur,&good,1,ws)==Status::ok);
  auto s=t.inspect();assert(s.count==1&&s.next_id==1&&s.rows[0].value==i&&s.rows[0]==s.index[0]);++retries;
 }
 alignas(T) std::byte storage[sizeof(T)];
 auto* p=std::construct_at(reinterpret_cast<T*>(storage)); T::Workspace old_ws(*p);std::destroy_at(p);
 p=std::construct_at(reinterpret_cast<T*>(storage));assert(p->commit_with_workspace(p->snapshot(),&add,1,old_ws)==Status::stale);std::destroy_at(p);
 std::printf("{\"rollback_checks\":%zu,\"retry_checks\":%zu,\"targeted_controls\":3,\"workspace_bytes\":%zu}\n",rolled,retries,sizeof(T::Workspace));
}
