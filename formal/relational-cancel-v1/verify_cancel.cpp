#include "fixed_index.hpp"
#include <cassert>
#include <cstdio>
#include <thread>
#include <barrier>
#include <type_traits>
using namespace atto_reference;
using T=Table<4>;
using P=CancellationTicket::Phase;
static_assert(!std::is_copy_constructible_v<CancellationTicket> && !std::is_move_constructible_v<CancellationTicket>);
int main(){
 constexpr std::array<Op,4> choices{{{Kind::insert,0,0,1},{Kind::update,0,1,2},{Kind::erase,0,0,0},{Kind::insert,0,1,3}}};
 std::size_t histories=0,cancels=0,success=0,rejected=0;
 // Every batch, all four operation boundaries and final decision, plus no cancellation.
 for(unsigned code=0;code<256;++code)for(unsigned budget=0;budget<=5;++budget){
  T t,oracle;Op first{Kind::insert,0,0,0};assert(t.commit_journal(t.snapshot(),&first,1)==Status::ok);assert(oracle.commit_journal(oracle.snapshot(),&first,1)==Status::ok);
  auto tok=t.snapshot();auto old=t.inspect();T::Cursor cursor;assert(t.open(tok,0,-10,10,cursor)==Status::ok);
  unsigned z=code;std::array<Op,4> batch{};for(auto& x:batch){x=choices[z%4];z/=4;}
  // Oracle first executes the permitted prefix on a separate table. Errors before cancellation win.
  auto prefix=budget<4?budget:4;Status expected=Status::cancelled;
  if(prefix){auto r=oracle.commit(oracle.snapshot(),batch.data(),prefix);if(r!=Status::ok)expected=r;else if(budget==5)expected=Status::ok;}
  CancellationTicket ticket;auto r=t.commit_cancellable(tok,batch.data(),4,ticket,budget);assert(r==expected);
  if(r==Status::ok){assert(t.inspect()==oracle.inspect()&&ticket.phase()==P::committed);assert(t.next(cursor).status==Status::stale);++success;}
  else {assert(t.inspect()==old&&t.snapshot()==tok);assert(t.next(cursor).status==Status::ok);if(r==Status::cancelled){assert(ticket.phase()==P::cancelled);++cancels;}else{assert(ticket.phase()==P::aborted);++rejected;}}
  auto current=t.inspect();assert(!ticket.cancel());auto again=t.commit_cancellable(t.snapshot(),batch.data(),4,ticket);assert(again==(r==Status::cancelled?Status::cancelled:Status::ticket_used));assert(t.inspect()==current);++histories;
 }
 // Force final-check cancellation after all eight operations, with rollback of IDs and rows.
 std::size_t positions=0;for(unsigned budget=0;budget<=8;++budget){T t;Op first{Kind::insert,0,0,0};assert(t.commit_journal(t.snapshot(),&first,1)==Status::ok);auto old=t.inspect();auto tok=t.snapshot();std::array<Op,8> ops{};for(unsigned i=0;i<8;++i)ops[i]={Kind::update,0,0,static_cast<I>(i+1)};CancellationTicket ticket;assert(t.commit_cancellable(tok,ops.data(),8,ticket,budget)==Status::cancelled);assert(t.inspect()==old&&t.snapshot()==tok);++positions;}
 // Concurrent request vs commit decision. Only the ticket is shared.
 std::size_t won=0,lost=0;for(int i=0;i<1024;++i){T t;auto tok=t.snapshot();auto old=t.inspect();CancellationTicket ticket;Op op{Kind::insert,0,0,1};std::barrier gate(2);bool request=false;std::thread canceller([&]{gate.arrive_and_wait();request=ticket.cancel();});gate.arrive_and_wait();auto r=t.commit_cancellable(tok,&op,1,ticket);canceller.join();if(request){assert(r==Status::cancelled&&ticket.phase()==P::cancelled&&t.inspect()==old&&t.snapshot()==tok);++won;}else{assert(r==Status::ok&&ticket.phase()==P::committed&&t.inspect().count==1);++lost;}}
 // Deterministic pre-cancel and late-cancel controls independent of thread scheduling.
 T t;Op op{Kind::insert,0,0,1};CancellationTicket pre;assert(pre.cancel());assert(t.commit_cancellable(t.snapshot(),&op,1,pre)==Status::cancelled);CancellationTicket post;assert(t.commit_cancellable(t.snapshot(),&op,1,post)==Status::ok);assert(!post.cancel());
 std::printf("{\"histories\":%zu,\"cancelled\":%zu,\"committed\":%zu,\"invalid_operation_rejections\":%zu,\"eight_operation_cancel_positions\":%zu,\"races\":1024,\"cancel_wins\":%zu,\"commit_wins\":%zu,\"deterministic_controls\":2}\n",histories,cancels,success,rejected,positions,won,lost);
}
