#include "../experiments/incremental_decl_id.hpp"
#include <fstream>
#include <iostream>
#include <set>
#include <cstdlib>
using atto::incremental::DeclId;
using atto::incremental::canonical;
void check(bool ok){if(!ok){std::cerr<<"identity parity failure\n";std::exit(1);}}
std::vector<std::string> split(std::string_view s,char c){
 std::vector<std::string> out;
 for(;;){auto i=s.find(c);out.emplace_back(s.substr(0,i));if(i==s.npos)break;s.remove_prefix(i+1);}
 return out;
}
std::string decode(std::string_view s){
 std::string out;for(std::size_t i=0;i<s.size();i+=2)out.push_back(static_cast<char>(std::stoi(std::string(s.substr(i,2)),nullptr,16)));
 return out;
}
std::string hex(std::string_view s){
 std::string out;constexpr char h[]="0123456789abcdef";for(unsigned char b:s){out.push_back(h[b>>4]);out.push_back(h[b&15]);}return out;
}
std::vector<std::string> seq(std::string_view s){
 if(s.empty())return {};
 auto parts=split(s,',');for(auto& p:parts)p=decode(p);return parts;
}
std::vector<std::string_view> views(const std::vector<std::string>& items){
 return {items.begin(),items.end()};
}
void deny(const DeclId& d){try{canonical(d);}catch(const std::invalid_argument&){return;}check(false);}
int main(int argc,char**argv){
 check(argc==2);std::ifstream in(argv[1]);check(in.good());std::string line;std::set<std::string> seen;
 while(std::getline(in,line)){
  auto f=split(line,'\t');check(f.size()==8);
  auto p=decode(f[0]),s=decode(f[2]),n=decode(f[5]);auto e=seq(f[3]),o=seq(f[6]);
  auto actual=hex(canonical({p,f[1],s,views(e),f[4],n,views(o)}));check(actual==f[7]&&seen.insert(actual).second);
 }
 check(seen.size()==13440);
 DeclId base{"workspace:shop","namespace","a.b",{},"function","send",{}};
 auto d=base;d.scope_kind="unknown";deny(d);
 d=base;d.scope="a..b";deny(d);
 d=base;d.scope="a\n";deny(d);
 d=base;d.package="";deny(d);
 d=base;d.name=std::string_view("x\0y",3);deny(d);
 for(auto s:{"../a.atto","/a.atto","x\\a.atto"}){d=base;d.scope_kind="file";d.scope=s;deny(d);}
 d=base;d.overload={""};deny(d);
 d=base;d.enclosing.assign(129,"a");deny(d);
 std::string long_name;for(int i=0;i<129;i++)long_name+="𐐀";d=base;d.name=long_name;deny(d);
 std::string big(4096,'a');d=base;d.overload.assign(128,big);deny(d);
 for(auto s:{"\xed\xa0\x80","\xc0\x80","\xf4\x90\x80\x80"}){d=base;d.name=s;deny(d);}
 std::cout<<"C++: "<<seen.size()<<" exact canonical byte matches; 15 invalid controls denied\n";
}
