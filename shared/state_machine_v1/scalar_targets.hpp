#pragma once
#include "typed.hpp"

namespace atto::state_machine_v1 {
// Numeric slots only. Never splice Atto identifiers into host source.
// A test consumes the two previous stack values (zero first, nonzero last).
inline std::vector<std::pair<char,std::size_t>> projection(const TypedProgram& ir) {
  std::vector<std::pair<char,std::size_t>> ops;
  auto push=[&](char kind,std::size_t index) {
    if (index>=ir.parameters.size()) throw std::logic_error("invalid projection slot");
    ops.emplace_back(kind,index);
  };
  if (ir.decisions.empty()) {
    push('p',ir.result_parameter);
    if (ir.condition!=no_owner) {
      push('p',ir.else_result);
      push('z',ir.condition);
    }
  } else for (const auto& node:ir.decisions) {
    if (node.condition==no_owner) push('p',node.result);
    else push('z',node.condition);
  }
  return ops;
}

inline std::string scalar_target(const TypedProgram& ir,std::string_view target) {
  const bool rust=target=="rust", c=target=="c", java=target=="java";
  const auto ops=projection(ir);
  if (target=="projection") {
    std::string out="atto.scalar.projection.v1 "+std::to_string(ir.parameters.size());
    for (auto [kind,index]:ops) out+=" "+std::string(1,kind)+std::to_string(index);
    return out+"\n";
  }
  if (!rust && !c && !java && target!="net") throw std::invalid_argument("target");
  const std::string prefix=rust ? "pub fn entry(" : c ?
    "#include <stdint.h>\nint64_t entry(" : java ?
    "final class Machine { static long entry(" :
    "public static class Machine { public static long entry(";
  std::string out=prefix;
  for (std::size_t i=0;i<ir.parameters.size();++i) {
    if (i) out+=", ";
    const auto name="p"+std::to_string(i);
    out+=rust ? "_"+name+": i64" : (c ? "int64_t " : "long ")+name;
  }
  out+=rust ? ") -> i64 {\n" : ") {\n";
  if (c) for (std::size_t i=0;i<ir.parameters.size();++i)
    out+="  (void)p"+std::to_string(i)+";\n";
  std::vector<std::string> stack;
  for (auto [kind,index]:ops) {
    const auto arg=(rust ? "_p" : "p")+std::to_string(index);
    if (kind=='p') { stack.push_back(arg); continue; }
    if (stack.size()<2) throw std::logic_error("projection underflow");
    auto other=std::move(stack.back());
    stack.pop_back();
    auto& zero=stack.back();
    zero=rust ? "(if "+arg+" == 0 { "+zero+" } else { "+other+" })" :
                "("+arg+" == 0 ? "+zero+" : "+other+")";
  }
  if (stack.size()!=1) throw std::logic_error("projection shape");
  return out+"  return "+stack.back()+";\n}"+(rust || c ? "\n" : " }\n");
}
} // namespace atto::state_machine_v1
