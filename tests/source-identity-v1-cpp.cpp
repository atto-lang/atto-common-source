// Host reference for pre-resolved fields, not compiler or guest execution.
#include <openssl/evp.h>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>
using Bytes = std::vector<unsigned char>;
static void require(bool ok) { if (!ok) throw std::runtime_error("source identity check failed"); }
static Bytes hex(std::string_view s) {
    auto digit = [](char c) -> unsigned {
        if (c >= '0' && c <= '9') return static_cast<unsigned>(c-'0');
        if (c >= 'a' && c <= 'f') return static_cast<unsigned>(c-'a'+10);
        throw std::runtime_error("invalid hex");
    };
    require(s.size()%2==0); Bytes b;
    for (std::size_t i=0;i<s.size();i+=2) b.push_back(static_cast<unsigned char>(16*digit(s[i])+digit(s[i+1])));
    return b;
}
static Bytes bytes(std::string_view s) { return Bytes(s.begin(),s.end()); }
static void field(Bytes& out, const Bytes& f) {
    require(f.size()<=UINT32_MAX); auto n=static_cast<std::uint32_t>(f.size());
    for (int shift=24;shift>=0;shift-=8) out.push_back(static_cast<unsigned char>(n>>shift));
    out.insert(out.end(),f.begin(),f.end());
}
static std::string uuid(const std::vector<Bytes>& fields) {
    Bytes b=bytes(std::string_view("atto.source-id.v1\0",18));
    for(const auto& f:fields) field(b,f);
    unsigned char digest[EVP_MAX_MD_SIZE]; unsigned int n=0;
    require(EVP_Digest(b.data(),b.size(),digest,&n,EVP_sha256(),nullptr)==1 && n==32);
    digest[6]=static_cast<unsigned char>((digest[6]&15)|128);
    digest[8]=static_cast<unsigned char>((digest[8]&63)|128);
    std::string result; constexpr std::string_view digits="0123456789abcdef";
    for(int i=0;i<16;i++) {
        if(i==4||i==6||i==8||i==10) result+='-';
        result+=digits[digest[i]>>4]; result+=digits[digest[i]&15];
    }
    return result;
}
static std::vector<std::string> split(const std::string& s) {
    std::vector<std::string> p; std::size_t start=0;
    while(true) { auto end=s.find('\t',start); p.push_back(s.substr(start,end==std::string::npos?end:end-start));
        if(end==std::string::npos) return p;
        start=end+1;
    }
}
int main(int argc,char** argv) {
    require(argc==2); std::ifstream in(argv[1]); require(in.good());
    std::set<std::string> domains; std::size_t count=0; std::string line;
    while(std::getline(in,line)) {
        if(line.starts_with('#')) continue;
        auto p=split(line); require(p.size()>=4);
        std::vector<Bytes> fields{bytes(p[0]),bytes(p[1])};
        for(std::size_t i=3;i<p.size();i++) fields.push_back(hex(p[i]));
        auto result=uuid(fields); require(result==p[2]);
        require(result[14]=='8' && std::string_view("89ab").find(result[19])!=std::string_view::npos);
        ++count; domains.insert(p[0]);
    }
    require(in.eof() && count==14 && domains.size()==10);
    for(auto bad:{"0","gg","0X"}) {
        bool rejected=false; try { (void)hex(bad); } catch(const std::runtime_error&) { rejected=true; }
        require(rejected);
    }
    std::cout<<count<<" UUID vectors, "<<domains.size()<<" domains, 3 malformed hex controls passed\n";
}
