#include "machine_abi.h"
#include "scalar_targets.hpp"
#include <cstring>

extern "C" int atto_machine_v1_compile(const unsigned char *source, size_t length,
                                       char *reply, size_t capacity) {
  if (!source || !reply || capacity < ATTO_MACHINE_V1_REPLY) return 0;
  auto publish=[reply](std::string_view text, int sign) {
    if (text.empty() || text.size()>ATTO_MACHINE_V1_REPLY) return 0;
    std::memcpy(reply, text.data(), text.size());
    return sign * static_cast<int>(text.size());
  };
  using namespace atto::state_machine_v1;
  try {
    if (length>ATTO_MACHINE_V1_SOURCE) reject("LIMIT",ATTO_MACHINE_V1_SOURCE);
    for (size_t i=0;i<length;++i) {
      unsigned char c=source[i];
      if (c>=127 || (c<32 && c!='\t' && c!='\r' && c!='\n')) reject("ENCODING",i);
    }
    std::string_view input(reinterpret_cast<const char*>(source),length);
    const auto ir=ProgramParser(input).parse();
    return publish(scalar_target(ir,"projection"),1);
  } catch (const std::runtime_error& e) {
    std::string_view message(e.what());
    return message.starts_with("E_SM_") ? publish(message,-1) : 0;
  } catch (...) {
    return 0; // Never unwind across a foreign stack.
  }
}
