#include "fixed_index.hpp"
using namespace atto_reference;
using T=Table<64>;
extern "C" Status journal64(T& t,Token token,const Op* ops,std::size_t n) noexcept {return t.commit_journal(token,ops,n);}
