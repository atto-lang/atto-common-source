#pragma once
#include <cstddef>
#include <map>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

// Declaration-only profile. Callers validate source encoding before parsing.
// All names are owned. Offsets are zero-based bytes in the original source.
namespace atto::state_machine_v1 {
struct Name { std::string text; std::size_t offset; };
struct Field { Name type, name; };
struct State {
  Name name;
  bool initial, terminal;
  std::vector<Field> fields;
};
struct Edge { Name from, to, operation, nonzero, error_type, variant; std::vector<Name> sources; };
struct Machine {
  Name name;
  std::vector<State> states;
  std::vector<Edge> edges;
};

[[noreturn]] inline void reject(std::string_view code, std::size_t offset) {
  throw std::runtime_error("E_SM_" + std::string(code) + " at byte " + std::to_string(offset));
}

class Parser {
  friend class ProgramParser;
  std::string_view source;
  std::size_t pos = 0, start = 0;
  std::string_view token;

  static bool first(char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
  }
  void next() {
    for (;;) {
      while (pos < source.size() && std::string_view(" \t\n\r").find(source[pos]) != std::string_view::npos)
        ++pos;
      if (source.substr(pos,2) != "//") break;
      while (pos < source.size() && source[pos] != '\n' && source[pos] != '\r') ++pos;
    }
    start = pos;
    if (pos == source.size()) { token = {}; return; }
    if (first(source[pos])) {
      ++pos;
      while (pos < source.size() && (first(source[pos]) ||
             (source[pos] >= '0' && source[pos] <= '9'))) ++pos;
      if (pos-start > 128) reject("LIMIT", start);
    } else if (source.substr(pos,2) == "->") pos += 2;
    else ++pos;
    token = source.substr(start,pos-start);
  }
  bool take(std::string_view word) {
    if (token != word) return false;
    next();
    return true;
  }
  void expect(std::string_view word) {
    if (!take(word)) reject("SYNTAX",start);
  }
  Name identifier() {
    if (token.empty() || !first(token.front()) || token == "_" ||
        token == "define" || token == "as" || token == "end")
      reject("IDENTIFIER",start);
    Name n{std::string(token),start};
    next();
    return n;
  }
public:
  explicit Parser(std::string_view input) : source(input) {
    if (input.size() > 65536) reject("LIMIT",65536);
    next();
  }
  Machine declaration() {
    expect("define");
    expect("state_machine");
    Machine m{identifier(),{},{}};
    expect("as");
    while (!take("end")) {
      if (take("transition")) {
        if (m.edges.size() >= 1024) reject("LIMIT",start);
        auto from = identifier();
        Name operation{"",0};
        if (take(":")) {
          operation = from;
          from = identifier();
        }
        expect("->");
        auto to = identifier();
        Name nonzero{"",0};
        if (take("where")) {
          if (operation.text.empty()) reject("GUARD_NAME",start);
          nonzero = identifier();
          expect("neq"); expect("0");
        }
        Name error{"",0}, variant{"",0};
        std::vector<Name> sources;
        if (take("fails")) {
          if (nonzero.text.empty()) reject("ERROR_WITHOUT_GUARD",start);
          error=identifier(); expect("."); variant=identifier();
          expect("(");
          do {
            if (sources.size()>=64) reject("LIMIT",start);
            sources.push_back(identifier());
          } while (take(","));
          expect(")");
        }
        m.edges.push_back({from,to,operation,nonzero,error,variant,std::move(sources)});
        expect(";");
        continue;
      }
      const bool initial = take("initial");
      const bool terminal = !initial && take("terminal");
      expect("state");
      if (m.states.size() >= 256) reject("LIMIT",start);
      State s{identifier(),initial,terminal,{}};
      expect("{");
      while (!take("}")) {
        if (s.fields.size() >= 64) reject("LIMIT",start);
        s.fields.push_back({identifier(),identifier()});
        expect(";");
      }
      m.states.push_back(std::move(s));
    }
    return m;
  }
  Machine parse() {
    auto m = declaration();
    if (!token.empty()) reject("TRAILING",start);
    return m;
  }
};

inline void validate(const Machine& m) {
  std::map<std::string,std::size_t> ids;
  const auto count = m.states.size();
  std::size_t root = count;
  for (std::size_t i=0; i<count; ++i) {
    const auto& s = m.states[i];
    if (!ids.emplace(s.name.text,i).second) reject("DUPLICATE_STATE",s.name.offset);
    if (s.initial) {
      if (root != count) reject("MULTIPLE_INITIAL",s.name.offset);
      root = i;
    }
    std::set<std::string> names;
    for (const auto& f : s.fields)
      if (!names.insert(f.name.text).second) reject("DUPLICATE_FIELD",f.name.offset);
  }
  if (root == count) reject("MISSING_INITIAL",m.name.offset);
  std::vector<std::set<std::size_t>> successors(count);
  std::set<std::string> operations;
  std::set<std::pair<std::size_t,std::size_t>> exclusive;
  for (const auto& e : m.edges) {
    if (!e.operation.text.empty() &&
        (ids.contains(e.operation.text) || !operations.insert(e.operation.text).second))
      reject("OPERATION_COLLISION",e.operation.offset);
    for (const Name* n : {&e.from,&e.to})
      if (!ids.contains(n->text)) reject("UNKNOWN_STATE",n->offset);
    if (!e.nonzero.text.empty()) {
      bool found = false;
      for (const auto& field : m.states.at(ids.at(e.to.text)).fields)
        if (field.name.text == e.nonzero.text && field.type.text == "int") found = true;
      if (!found) reject("GUARD_FIELD",e.nonzero.offset);
    }
    const auto from = ids.at(e.from.text);
    for (const auto& source : e.sources) {
      bool found=false;
      for (const auto& f : m.states[from].fields)
        if (f.name.text==source.text) found=true;
      if (!found) reject("ERROR_SOURCE",source.offset);
    }
    if (m.states[from].terminal) reject("TERMINAL_EDGE",e.from.offset);
    // Parallel edges need distinct operation identities. Guarded outcomes
    // still resolve by endpoint pair, so keep those pairs unambiguous.
    const auto to=ids.at(e.to.text);
    const bool unique=e.operation.text.empty() || !e.nonzero.text.empty();
    if (!successors[from].insert(to).second && (unique || exclusive.contains({from,to})))
      reject("DUPLICATE_EDGE",e.from.offset);
    if (unique) exclusive.emplace(from,to);
  }
  std::vector<std::size_t> queue{root};
  std::vector<bool> seen(count,false);
  seen[root] = true;
  for (std::size_t i=0; i<queue.size(); ++i) {
    const auto id = queue[i];
    if (successors[id].empty() && !m.states[id].terminal)
      reject("DEAD_END",m.states[id].name.offset);
    for (auto next : successors[id]) {
      if (seen[next]) continue;
      seen[next] = true;
      queue.push_back(next);
    }
  }
  for (std::size_t i=0; i<count; ++i)
    if (!seen[i]) reject("UNREACHABLE",m.states[i].name.offset);
}

// Stable declaration order. Only ASCII identifier tokens enter string values.
// Field types remain unresolved until the enclosing module is checked.
inline std::string analyze(std::string_view input) {
  const Machine m = Parser(input).parse();
  validate(m);
  std::ostringstream out;
  out << R"({"schema":"atto.machine.graph.v1","machine":")" << m.name.text
      << R"(","states":[)";
  bool comma = false;
  for (const auto& s : m.states) {
    if (comma) out << ',';
    comma = true;
    out << R"({"name":")" << s.name.text << R"(","offset":)" << s.name.offset
        << R"(,"kind":")" << (s.initial ? "initial" : s.terminal ? "terminal" : "ordinary")
        << R"(","fields":[)";
    bool more = false;
    for (const auto& f : s.fields) {
      if (more) out << ',';
      more = true;
      out << R"({"name":")" << f.name.text << R"(","type":")" << f.type.text
          << R"(","offset":)" << f.name.offset << '}';
    }
    out << "]}";
  }
  out << R"(],"edges":[)";
  comma = false;
  for (const auto& e : m.edges) {
    if (comma) out << ',';
    comma = true;
    out << '{';
    if (!e.operation.text.empty()) out << R"("operation":")" << e.operation.text << R"(",)";
    if (!e.nonzero.text.empty()) out << R"("nonzero":")" << e.nonzero.text << R"(",)";
    if (!e.error_type.text.empty()) {
      out << R"("failure":{"type":")" << e.error_type.text << R"(","variant":")" << e.variant.text;
      if (e.sources.size()==1) out << R"(","source":")" << e.sources.front().text << R"("},)";
      else {
        out << R"(","sources":[)";
        for (std::size_t i=0;i<e.sources.size();++i)
          out << (i ? "," : "") << '"' << e.sources[i].text << '"';
        out << "]},";
      }
    }
    out << R"("from":")" << e.from.text << R"(","to":")" << e.to.text
        << R"(","offset":)" << e.from.offset << '}';
  }
  out << "]}\n";
  return out.str();
}
} // namespace atto::state_machine_v1
