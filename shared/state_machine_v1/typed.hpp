#pragma once
#include "analyze.hpp"
#include <algorithm>

namespace atto::state_machine_v1 {
// A slot is a checked int parameter index. No guest identifier is emitted as code.
struct PayloadSlot { Name field; std::size_t parameter; bool retained; };
struct Owner {
  Name binding, operation;
  std::size_t state;
  std::vector<PayloadSlot> payload;
  std::size_t predecessor; // index of previous owner, or no_owner for construction
};
inline constexpr std::size_t no_owner = static_cast<std::size_t>(-1);
struct TypedProgram {
  Machine graph;
  std::vector<Name> parameters, parameter_types;
  Name result_type;
  std::set<std::string> types{"int"};
  std::vector<Owner> owners;
  std::size_t result_parameter;
  std::size_t condition = no_owner, else_result = no_owner;
  std::vector<Owner> else_owners;
};

class ProgramParser {
  Parser p;
  TypedProgram ir{};
  enum class Mode { Tail, Value, Statement };
  bool exits_callable = false;
  bool return_marker() { return p.take("return") || p.take("^"); }
  bool conditional_binding() const {
    Parser look=p;
    if (!look.take("const")) return false;
    look.identifier();
    return look.take("=") && look.token=="if";
  }
  std::map<std::string,std::size_t> states, arguments, bindings;
  std::map<std::pair<std::size_t,std::size_t>,std::string> edges;
  std::map<std::string,std::size_t> operations;
  std::map<std::string,std::string> guards;
  std::size_t live = no_owner;

  void transfer_prefix() {
    if (p.token == "rt") reject("USE_TAKE_BANG",p.start);
    if (p.token != "take") reject("MISSING_TAKE",p.start);
    const auto bang = p.start + 4;
    p.next();
    if (p.start != bang || p.token != "!") reject("TAKE_SYNTAX",bang);
    const auto after = bang+1;
    if (after >= p.source.size() ||
        std::string_view(" \r\t\n").find(p.source[after]) == std::string_view::npos)
      reject("TAKE_SYNTAX",after);
    p.next();
  }
  std::size_t current(Name owner) const {
    const auto it = bindings.find(owner.text);
    if (it == bindings.end()) reject("UNKNOWN_OWNER",owner.offset);
    if (it->second != live) reject("MOVED",owner.offset);
    return live;
  }
  void bind(bool checked=false) {
    if (ir.owners.size()>=256) reject("LIMIT",p.start);
    const auto dest = checked ? Name{"",p.start} : p.identifier();
    if (arguments.contains(dest.text) || bindings.contains(dest.text))
      reject("DUPLICATE_BINDING",dest.offset);
    if (!checked) p.expect("=");
    const auto machine = p.identifier();
    if (machine.text != ir.graph.name.text) reject("MACHINE",machine.offset);
    p.expect(".");
    const auto target = p.identifier();
    const bool named = operations.contains(target.text);
    if (!named && !states.contains(target.text)) reject("UNKNOWN_STATE",target.offset);
    if (checked != guards.contains(target.text))
      reject(checked ? "INFALLIBLE" : "UNHANDLED_FAILURE",target.offset);
    const auto id = named ? operations.at(target.text) : states.at(target.text);
    const auto& state = ir.graph.states[id];
    p.expect("(");
    Owner next{dest,target,id,{},live};
    std::map<std::string,std::size_t> previous;
    if (live == no_owner) {
      if (named || !state.initial) reject("INITIAL_ONLY",target.offset);
    } else {
      transfer_prefix();
      const auto source = current(p.identifier());
      const auto& old = ir.owners[source];
      const auto edge = edges.find({old.state,id});
      if (edge == edges.end()) reject("ILLEGAL_EDGE",target.offset);
      if (edge->second != (named ? target.text : std::string{}))
        reject("WRONG_OPERATION",target.offset);
      for (const auto& slot : old.payload) previous.emplace(slot.field.text,slot.parameter);
    }
    bool comma = live != no_owner;
    for (const auto& field : state.fields) {
      const auto it = previous.find(field.name.text);
      if (it != previous.end()) {
        if (ir.parameter_types.at(it->second).text != field.type.text)
          reject("RETAIN_TYPE",field.name.offset);
        next.payload.push_back({field.name,it->second,true});
        continue;
      }
      if (comma && !p.take(",")) reject("PAYLOAD_ARITY",p.start);
      if (p.token == ")") reject("PAYLOAD_ARITY",p.start);
      const auto arg = p.identifier();
      if (!arguments.contains(arg.text) ||
          ir.parameter_types.at(arguments.at(arg.text)).text != field.type.text) reject("PAYLOAD_TYPE",arg.offset);
      next.payload.push_back({field.name,arguments.at(arg.text),false});
      comma = true;
    }
    if (!p.take(")")) reject("PAYLOAD_ARITY",p.start);
    if (checked) {
      for (const auto& slot : next.payload)
        if (slot.field.text==guards.at(target.text)) ir.condition=slot.parameter;
      if (ir.condition==no_owner) reject("GUARD_FIELD",target.offset);
    } else p.expect(";");
    // Only publish a successor after all checks. Old bindings stay as tombstones.
    live = ir.owners.size();
    if (!checked) bindings.emplace(dest.text,live);
    ir.owners.push_back(std::move(next));
  }
public:
  explicit ProgramParser(std::string_view source) : p(source) {}
  TypedProgram parse() {
    while (p.token == "define") {
      const Parser saved = p;
      p.next();
      if (!p.take("distinct")) { p = saved; break; }
      const auto type = p.identifier();
      if (!ir.types.insert(type.text).second) reject("DUPLICATE_TYPE",type.offset);
      p.expect("="); p.expect("int"); p.expect(";");
    }
    ir.graph = p.declaration();
    if (ir.types.contains(ir.graph.name.text)) reject("DUPLICATE_TYPE",ir.graph.name.offset);
    validate(ir.graph);
    for (const auto& state : ir.graph.states) {
      states.emplace(state.name.text,states.size());
      for (const auto& f : state.fields)
        if (!ir.types.contains(f.type.text)) reject("FIELD_TYPE",f.type.offset);
    }
    for (const auto& e : ir.graph.edges) {
      if (!e.nonzero.text.empty()) guards.emplace(e.operation.text,e.nonzero.text);
      const auto to = states.at(e.to.text);
      edges.emplace(std::make_pair(states.at(e.from.text),to),e.operation.text);
      if (!e.operation.text.empty()) operations.emplace(e.operation.text,to);
    }
    p.expect("fnc"); p.expect("main"); p.expect("(");
    do {
      if (arguments.size() == 4) reject("LIMIT",p.start);
      const auto arg = p.identifier();
      if (!arguments.emplace(arg.text,arguments.size()).second)
        reject("DUPLICATE_BINDING",arg.offset);
      ir.parameters.push_back(arg);
      p.expect(":");
      auto type = p.identifier();
      if (!ir.types.contains(type.text)) reject("PARAMETER_TYPE",type.offset);
      ir.parameter_types.push_back(type);
    } while (p.take(","));
    p.expect(")"); p.expect(":");
    ir.result_type = p.identifier();
    if (!ir.types.contains(ir.result_type.text)) reject("RESULT_TYPE",ir.result_type.offset);
    p.expect("{");
    bindings_until_exit(true);
    const bool binding = conditional_binding();
    Name result{"",0};
    if (binding) {
      p.expect("const");
      result=p.identifier();
      if (bindings.contains(result.text) || arguments.contains(result.text))
        reject("DUPLICATE_BINDING",result.offset);
      p.expect("=");
    }
    const bool outer = !binding && return_marker();
    if (!binding && p.take("match")) {
      transition_match();
    } else if (p.take("if")) {
      const auto guard = p.identifier();
      if (!arguments.contains(guard.text) ||
          ir.parameter_types.at(arguments.at(guard.text)).text != "int")
        reject("GUARD_TYPE",guard.offset);
      ir.condition = arguments.at(guard.text);
      p.expect("eq"); p.expect("0");
      const bool statement=p.take("do");
      if (statement && (binding || outer)) reject("STATEMENT_VALUE",p.start);
      if (!statement) p.expect("then");
      const auto mode=statement ? Mode::Statement : Mode::Value;
      // Fork the live owner and tombstones. Both arms must return a terminal field.
      auto alternate = *this;
      bindings_until_exit();
      finish_path(mode);
      p.expect("else");
      alternate.p = p;
      alternate.bindings_until_exit();
      alternate.finish_path(mode);
      p = alternate.p;
      p.expect("fi");
      ir.else_result = alternate.ir.result_parameter;
      ir.else_owners = std::move(alternate.ir.owners);
      if (binding) {
        p.expect(";");
        return_marker();
        const auto returned=p.identifier();
        if (returned.text!=result.text) {
          // An explicit arm return bypasses this continuation.
          if (!arguments.contains(returned.text)) reject("RESULT_BINDING",returned.offset);
          const auto slot=arguments.at(returned.text);
          if (ir.parameter_types.at(slot).text!=ir.result_type.text)
            reject("RESULT_TYPE",returned.offset);
          if (!exits_callable) ir.result_parameter=slot;
          if (!alternate.exits_callable) ir.else_result=slot;
        }
        p.expect(";");
      } else if (!statement) p.take(";");
    } else finish_path(Mode::Tail);
    p.expect("}");
    if (!p.token.empty()) reject("TRAILING",p.start);
    return std::move(ir);
  }
private:
  void arm_binding(bool recovery) {
    p.expect("on");
    if (!p.take(recovery ? "Failure" : "Success")) reject("OUTCOME_ARM",p.start);
    p.expect("(");
    auto name=p.identifier();
    if (bindings.contains(name.text) || arguments.contains(name.text))
      reject("DUPLICATE_BINDING",name.offset);
    if (recovery) { p.expect(","); p.expect("_"); }
    p.expect(")"); p.expect("->"); p.expect("{");
    ir.owners.at(live).binding=name;
    bindings.emplace(name.text,live);
    bindings_until_exit();
    finish_path(Mode::Value);
    p.expect("}");
  }
  void transition_match() {
    if (live==no_owner) reject("UNKNOWN_OWNER",p.start);
    // Stage a successor on a separate path. Never publish it to the failure arm.
    auto success=*this;
    success.bind(true);
    success.p.expect("over");
    success.arm_binding(false);
    p=success.p;
    // Transfer the original payload under a fresh name. Keep the source
    // binding as a tombstone even though the state and revision are unchanged.
    bindings.at(ir.owners.at(live).binding.text)=no_owner;
    arm_binding(true);
    p.expect("end"); p.expect(";");
    // All scalar emitters select owners on zero and else_owners on nonzero.
    ir.condition=success.ir.condition;
    ir.else_result=success.ir.result_parameter;
    ir.else_owners=std::move(success.ir.owners);
  }
  void bindings_until_exit(bool allow_result=false) {
    while (!(allow_result && conditional_binding()) && p.take("const")) {
      bind();
    }
  }
  void finish_path(Mode mode) {
    // Only terminal projections occur here. An explicit arm return
    // exits the callable. Imperative exits must explicitly leave main.
    if (mode != Mode::Tail) {
      const bool marker=return_marker();
      exits_callable=marker;
      if (mode==Mode::Statement && !marker) reject("RETURN_REQUIRED",p.start);
    }
    if (p.token=="else" || p.token=="fi") reject("MISSING_RESULT",p.start);
    const auto& owner = ir.owners.at(current(p.identifier()));
    p.expect(".");
    const auto field = p.identifier();
    const auto it = std::find_if(owner.payload.begin(),owner.payload.end(),
      [&](const PayloadSlot& slot){return slot.field.text == field.text;});
    if (it == owner.payload.end()) reject("FIELD_ACCESS",field.offset);
    if (!ir.graph.states[owner.state].terminal) reject("UNRESOLVED_OWNER",owner.binding.offset);
    if (ir.parameter_types.at(it->parameter).text != ir.result_type.text)
      reject("RESULT_TYPE",field.offset);
    ir.result_parameter = it->parameter;
    if (mode==Mode::Value) p.take(";");
    else p.expect(";");
  }
};
} // namespace atto::state_machine_v1
