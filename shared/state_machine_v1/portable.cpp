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
  section(10,std::string("\1\4\0\x20",4)+static_cast<char>(ir.result_parameter)+"\x0b");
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
