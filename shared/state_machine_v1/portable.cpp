// Standalone reference emitters for the scalar profile. Input is ASCII on stdin.
#include "scalar_targets.hpp"
#include <iostream>

using atto::state_machine_v1::TypedProgram;
static std::string llvm_ir(const TypedProgram& ir) {
  std::string s = "define i64 @entry(";
  for (std::size_t i=0; i<ir.parameters.size(); ++i) {
    if (i) s += ", ";
    s += "i64 %p"+std::to_string(i);
  }
  if (!ir.decisions.empty()) {
    s+=") {\n";
    std::vector<std::string> values;
    for (const auto& node:ir.decisions) {
      if (node.condition==atto::state_machine_v1::no_owner) {
        values.push_back("%p"+std::to_string(node.result));
        continue;
      }
      const auto id=std::to_string(values.size());
      s+="  %test"+id+" = icmp eq i64 %p"+std::to_string(node.condition)+", 0\n";
      s+="  %val"+id+" = select i1 %test"+id+", i64 "+values.at(node.zero)+", i64 "+values.at(node.nonzero)+"\n";
      values.push_back("%val"+id);
    }
    return s+"  ret i64 "+values.back()+"\n}\n";
  }
  if (ir.condition != atto::state_machine_v1::no_owner)
    return s + ") {\n  %test = icmp eq i64 %p"+std::to_string(ir.condition)+", 0\n"
           "  %slot = select i1 %test, i64 %p"+std::to_string(ir.result_parameter)
           +", i64 %p"+std::to_string(ir.else_result)+"\n  ret i64 %slot\n}\n";
  return s + ") {\n  ret i64 %p"+std::to_string(ir.result_parameter)+"\n}\n";
}
static std::string wasm(const TypedProgram& ir) {
  // Nested trees may exceed one-byte body and section lengths.
  auto length=[](std::size_t size) {
    std::string bytes;
    do {
      const auto low=size & 127;
      size >>= 7;
      bytes+=static_cast<char>(low | (size ? 128 : 0));
    } while (size);
    return bytes;
  };
  const auto n = ir.parameters.size();
  if (n < 1 || n > 4) throw std::runtime_error("slot");
  std::string m("\0asm\1\0\0\0",8);
  auto section = [&](char id,const std::string& body) {
    m += id;
    m += length(body.size());
    m += body;
  };
  section(1,std::string("\1\x60",2)+static_cast<char>(n)+std::string(n,'\x7e')+"\1\x7e");
  section(3,std::string("\1\0",2));
  section(7,std::string("\1\5entry\0\0",9));
  std::string body(1,'\0');
  auto get = [&](std::size_t index) {
    if (index>=n) throw std::runtime_error("slot");
    body += '\x20';
    body += static_cast<char>(index);
  };
  if (!ir.decisions.empty()) {
    // The tree is stored in left-to-right postorder for stack emission.
    for (const auto& node:ir.decisions) {
      if (node.condition==atto::state_machine_v1::no_owner) get(node.result);
      else { get(node.condition); body+="\x50\x1b"; }
    }
  } else {
    get(ir.result_parameter);
    if (ir.condition != atto::state_machine_v1::no_owner) {
      get(ir.else_result);
      get(ir.condition);
      body += "\x50\x1b";
    }
  }
  body += '\x0b';
  section(10,std::string(1,'\1')+length(body.size())+body);
  return m;
}
int main(int argc,char** argv) try {
  if (argc != 2) return 2;
  std::string input;
  char c;
  while (std::cin.get(c)) {
    if (input.size() >= 65536 || static_cast<unsigned char>(c) >= 127 ||
        (c < 32 && c != '\t' && c != '\n' && c != '\r')) return 2;
    input += c;
  }
  if (!std::cin.eof()) return 2;
  const auto ir = atto::state_machine_v1::ProgramParser(input).parse();
  const std::string_view target(argv[1]);
  if (target == "llvm") std::cout << llvm_ir(ir);
  else if (target == "wasm") std::cout << wasm(ir);
  else if (target=="projection" || target=="c" || target=="java" || target=="net" || target=="rust")
    std::cout << atto::state_machine_v1::scalar_target(ir,target);
  else return 2;
  return std::cout.flush() ? 0 : 2;
} catch (const std::exception& e) {
  std::cerr << e.what() << '\n';
  return 1;
}
