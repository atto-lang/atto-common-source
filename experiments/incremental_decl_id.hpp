#pragma once
// Reference codec for native C++ adapters; not compiler resolution.
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>
namespace atto::incremental {
struct DeclId {
    std::string_view package, scope_kind, scope;
    std::vector<std::string_view> enclosing;
    std::string_view kind, name;
    std::vector<std::string_view> overload;
};
inline void deny() { throw std::invalid_argument("invalid declaration identity"); }
inline void text(std::string_view s, std::size_t max = 4096) {
    if (s.empty() || s.size() > max) deny();
    for (std::size_t i = 0; i < s.size();) {
        auto b = static_cast<unsigned char>(s[i++]);
        if (b < 32 || b == 127) deny();
        if (b < 128) continue;
        unsigned count, cp, min;
        if (b >= 0xc2 && b <= 0xdf) { count=1; cp=b&31; min=0x80; }
        else if (b >= 0xe0 && b <= 0xef) { count=2; cp=b&15; min=0x800; }
        else if (b >= 0xf0 && b <= 0xf4) { count=3; cp=b&7; min=0x10000; }
        else { deny(); return; }
        if (count > s.size()-i) deny();
        while (count--) {
            auto c=static_cast<unsigned char>(s[i++]);
            if ((c&0xc0)!=0x80) deny();
            cp=(cp<<6)|(c&63);
        }
        if (cp<min || cp>0x10ffff || (cp>=0xd800 && cp<=0xdfff)) deny();
    }
}
inline void u32(std::string& out, std::uint32_t n) {
    if (out.size()+4>65536) deny();
    for (int shift=24;shift>=0;shift-=8) out.push_back(static_cast<char>((n>>shift)&255));
}
inline void frame(std::string& out, std::string_view s) {
    text(s);
    if (out.size()+4+s.size()>65536) deny();
    u32(out,static_cast<std::uint32_t>(s.size()));
    out.append(s);
}
inline void sequence(std::string& out, const std::vector<std::string_view>& v) {
    if (v.size()>128) deny();
    u32(out,static_cast<std::uint32_t>(v.size()));
    for (auto s:v) frame(out,s);
}
inline bool alpha(char c) { return (c>='A'&&c<='Z')||(c>='a'&&c<='z')||c=='_'; }
inline std::string canonical(const DeclId& d) {
    text(d.package,512); text(d.scope); text(d.name,512);
    char tag;
    if (d.scope_kind=="namespace") {
        bool first=true;
        for (char c:d.scope) {
            if (first) { if (!alpha(c)) deny(); first=false; }
            else if (c=='.') first=true;
            else if (!alpha(c) && !(c>='0'&&c<='9')) deny();
        }
        if (first) deny();
        tag='N';
    } else if (d.scope_kind=="file") {
        if ((d.scope.size() < 5 || d.scope.substr(d.scope.size() - 5) != ".atto") || d.scope.find('\\')!=d.scope.npos || d.scope.find(':')!=d.scope.npos) deny();
        auto remain=d.scope;
        for (;;) {
            auto end=remain.find('/');
            auto part=remain.substr(0,end);
            if (part.empty()||part=="."||part=="..") deny();
            if (end==remain.npos) break;
            remain.remove_prefix(end+1);
        }
        tag='F';
    } else { deny(); return {}; }
    if (d.kind!="function"&&d.kind!="method"&&d.kind!="constructor"&&d.kind!="type"&&d.kind!="field"&&d.kind!="actor"&&d.kind!="constant") deny();
    std::string out="atto.incremental.decl-id.v1";
    out.push_back('\0');
    frame(out,d.package); out.push_back(tag); frame(out,d.scope);
    sequence(out,d.enclosing); frame(out,d.kind); frame(out,d.name); sequence(out,d.overload);
    return out;
}
}
