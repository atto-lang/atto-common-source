#include "fixed_index.hpp"
using namespace atto_reference;
using T=Table<64>;
extern "C" Status workspace_commit_64(T& t,Token token,const Op* ops,std::size_t n,T::Workspace& ws) noexcept {return t.commit_with_workspace(token,ops,n,ws);}
extern "C" Status original_commit_64(T& t,Token token,const Op* ops,std::size_t n) noexcept {return t.commit(token,ops,n);}
