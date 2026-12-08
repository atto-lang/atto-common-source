#include "fixed_index.hpp"
using T=atto_reference::Table<64>;
extern "C" atto_reference::Status cursor_open(const T& t,T::Cursor& c,atto_reference::Token token,atto_reference::I prefix,atto_reference::I lo,atto_reference::I hi) noexcept {return t.open(token,prefix,lo,hi,c);}
extern "C" void cursor_next(const T& t,T::Cursor& c,T::Step& out) noexcept {out=t.next(c);}
