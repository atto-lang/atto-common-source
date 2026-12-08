#include "fixed_index.hpp"
#include <type_traits>
using namespace atto_reference;
using T=Table<64>;
static_assert(sizeof(Key)==24);
static_assert(sizeof(T::State)==24+2*64*sizeof(Key));
static_assert(sizeof(T)<=3200);
static_assert(sizeof(T::Cursor)<=48);
static_assert(sizeof(T::Result)<=544);
extern "C" Status bounded_commit_64(T& t,Token token,const Op* ops,std::size_t n) noexcept {
    return t.commit(token,ops,n);
}
extern "C" void bounded_query_64(const T& t,Token token,I p,I lo,I hi,T::Result& out) noexcept {
    out=t.query(token,p,lo,hi);
}
extern "C" Status bounded_cursor_open_64(const T& t,Token token,I p,I lo,I hi,T::Cursor& c) noexcept {
    return t.open(token,p,lo,hi,c);
}
extern "C" void bounded_cursor_next_64(const T& t,T::Cursor& c,T::Step& out) noexcept {
    out=t.next(c);
}
