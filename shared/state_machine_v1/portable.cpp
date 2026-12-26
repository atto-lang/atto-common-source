// Standalone reference emitters for the scalar profile. Input is ASCII on stdin.
#include "typed.hpp"
#include <iostream>

using atto::state_machine_v1::TypedProgram;
static std::string llvm_ir(const TypedProgram& ir) {
  std::string s = "define i64 @entry(";
  for (std::size_t i=0; i<ir.parameters.size(); ++i) {
    if (i) s += ", ";
    s += "i64 %p"+std::to_string(i);
  }
  if (ir.condition != atto::state_machine_v1::no_owner)
    return s + ") {\n  %test = icmp eq i64 %p"+std::to_string(ir.condition)+", 0\n"
           "  %slot = select i1 %test, i64 %p"+std::to_string(ir.result_parameter)
           +", i64 %p"+std::to_string(ir.else_result)+"\n  ret i64 %slot\n}\n";
  return s + ") {\n  ret i64 %p"+std::to_string(ir.result_parameter)+"\n}\n";
}
static std::string wasm(const TypedProgram& ir) {
  // Counts, section lengths and parameter indices fit unsigned one-byte LEB128.
  const auto n = ir.parameters.size();
  if (n < 1 || n > 4 || ir.result_parameter >= n) throw std::runtime_error("slot");
  std::string m("\0asm\1\0\0\0",8);
  auto section = [&](char id,const std::string& body) {
    if (body.size() >= 128) throw std::runtime_error("length");
    m += id;
    m += static_cast<char>(body.size());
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
  get(ir.result_parameter);
  if (ir.condition != atto::state_machine_v1::no_owner) {
    get(ir.else_result);
    get(ir.condition);
    body += "\x50\x1b"; // i64.eqz, select
  }
  body += '\x0b';
  section(10,std::string(1,'\1')+static_cast<char>(body.size())+body);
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
  else return 2;
  return std::cout.flush() ? 0 : 2;
} catch (const std::exception& e) {
  std::cerr << e.what() << '\n';
  return 1;
}
