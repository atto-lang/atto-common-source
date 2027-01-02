// Host evaluator for the small AttoLang subset used by pure shared stdlib units.
// It exists so that boundary vectors run against the real .atto source bytes.
// It is NOT an AttoLang compiler: it does no type, ownership or effect checking,
// and a passing vector is not guest execution evidence for any backend.
// Anything outside the subset is an error, never a silent skip. Integer results
// outside signed i64 throw, so an unguarded overflow fails the vector.
import {readFileSync} from 'node:fs';

const I64_MIN = -(2n ** 63n), I64_MAX = 2n ** 63n - 1n;
const i64 = value => {
  if (value < I64_MIN || value > I64_MAX) throw new Error(`i64 overflow: ${value}`);
  return value;
};
const ESCAPES = {n: '\n', r: '\r', t: '\t', '0': '\0', '"': '"', '\\': '\\'};
const TOKEN = /\s+|\/\/[^\n]*|(?<str>"(?:[^"\\]|\\[\s\S])*")|(?<int>\d+)|(?<word>(?:take|borrow)!|[A-Za-z_]\w*)|(?<op><-|->|>>>|&&|\|\||==|!=|<=|>=|[-+*\/<>=!&|(){}\[\],;:.])/y;

function tokenize(source) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(source);
    if (!m) throw new Error(`unsupported source at ${at}: ${source.slice(at, at + 30)}`);
    const {str, int, word, op} = m.groups;
    if (str !== undefined) {
      out.push({k: 'str', v: str.slice(1, -1).replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (all, hex, c) => {
        if (hex) return String.fromCharCode(parseInt(hex, 16));
        if (!(c in ESCAPES)) throw new Error(`unsupported escape ${all}`);
        return ESCAPES[c];
      })});
    } else if (int !== undefined) out.push({k: 'int', v: BigInt(int)});
    else if (word !== undefined) out.push({k: 'word', v: word});
    else if (op !== undefined) out.push({k: 'op', v: op});
  }
  out.push({k: 'eof', v: '<eof>'});
  return out;
}

const PRECEDENCE = [['||'], ['&&'], ['eq', 'neq', '==', '!='], ['<', '<=', '>', '>='], ['&'], ['>>>'], ['+', '-'], ['*', '/']];
const BINDERS = ['let', 'val', 'const'];

class Parser {
  constructor(tokens) { this.t = tokens; this.i = 0; }
  is(v, n = 0) { const x = this.t[this.i + n]; return x.k !== 'str' && x.v === v; }
  opt(v) { if (!this.is(v)) return false; this.i++; return true; }
  need(v) { if (!this.opt(v)) throw new Error(`expected ${v}, got ${this.t.slice(this.i, this.i + 6).map(x => x.v).join(' ')}`); }
  word() { const x = this.t[this.i++]; if (x.k !== 'word') throw new Error(`expected name, got ${x.v}`); return x.v; }
  type() {
    this.word();
    if (this.opt('<')) { do this.type(); while (this.opt(',')); this.need('>'); }
  }
  // `Type name`, `name: Type`, or an inferred `name`.
  binding() {
    if (this.t[this.i + 1].k === 'word' || this.is('<', 1)) { this.type(); return this.word(); }
    const name = this.word();
    if (this.opt(':')) this.type();
    return name;
  }
  params() {
    const names = [];
    this.need('(');
    while (!this.opt(')')) {
      while (this.opt('borrow!') || this.opt('borrow') || this.opt('mut')) { /* loans are not modelled */ }
      this.type(); names.push(this.word());
      if (!this.is(')')) this.need(',');
    }
    return names;
  }
  result() { if (!this.opt('->')) this.need(':'); this.type(); }
  unit() {
    const unit = {imports: [], fns: new Map(), classes: new Map()};
    while (this.opt('import')) {
      this.need('module');
      const name = this.word(), local = this.opt('as') ? this.word() : name;
      this.need('from');
      let from = this.t[this.i++].v;
      while (this.opt('.')) from += '.' + this.word();
      unit.imports.push({local, from});
      this.need(';');
    }
    let wrapped = false;
    if (this.is('define') && (this.is('module', 1) || this.is('module', 2))) {
      this.i++; this.opt('pub'); this.need('module'); this.word(); this.need('as'); wrapped = true;
    }
    while (!this.is('end') && !this.is('<eof>')) {
      const pub = this.opt('pub');
      if (this.opt('fnc')) {
        const name = this.word(), params = this.params();
        this.result();
        unit.fns.set(name, {pub, params, body: this.block()});
      } else {
        this.need('define'); this.need('class');
        const name = this.word(); this.need('as');
        unit.classes.set(name, this.classBody());
      }
    }
    if (wrapped) this.need('end');
    this.need('<eof>');
    return unit;
  }
  classBody() {
    const cls = {fields: [], methods: new Map()};
    while (!this.opt('end')) {
      this.opt('pub');
      if (BINDERS.some(b => this.is(b))) {
        const fixed = !this.is('let'); this.i++; this.opt('mut');
        const name = this.binding(), init = this.opt('=') ? this.expr() : null;
        this.need(';');
        cls.fields.push({name, fixed, init});
      } else {
        const name = this.word();
        if (this.is('mut', 1) && this.is('self', 2)) { this.need('('); this.need('mut'); this.need('self'); this.need(')'); }
        const params = this.params();
        this.result();
        cls.methods.set(name, {params, body: this.block()});
      }
    }
    return cls;
  }
  block() { this.need('{'); const body = this.until('}'); this.need('}'); return body; }
  until(...stops) {
    const body = [];
    while (!stops.some(s => this.is(s))) {
      if (this.is('<eof>')) throw new Error('unterminated block');
      body.push(this.statement());
    }
    return body;
  }
  set() {
    this.need('set');
    const target = this.postfix(); this.need('<-');
    return {k: 'set', target, value: this.expr()};
  }
  statement() {
    if (this.opt('if')) {
      const arms = [];
      let other = [];
      do { const c = this.expr(); this.need('do'); arms.push([c, this.until('elif', 'else', 'fi')]); } while (this.opt('elif'));
      if (this.opt('else')) other = this.until('fi');
      this.need('fi');
      return {k: 'if', arms, other};
    }
    if (this.opt('while')) {
      const test = this.expr(); this.need('do');
      const body = this.until('done'); this.need('done');
      return {k: 'while', test, body};
    }
    if (this.opt('loop')) return {k: 'while', test: {k: 'lit', v: true}, body: this.block()};
    if (this.opt('for')) {
      this.need('(');
      if (this.is('const') && this.is('of', 2)) {
        this.i++;
        const name = this.word(); this.need('of');
        const items = this.expr(); this.need(')');
        return {k: 'of', name, items, body: this.block()};
      }
      const init = this.statement(), test = this.expr(); this.need(';');
      const step = this.set(); this.need(')');
      return {k: 'for', init, test, step, body: this.block()};
    }
    let s;
    if (BINDERS.some(b => this.is(b))) {
      const fixed = !this.is('let'); this.i++; this.opt('mut');
      const name = this.binding(); this.need('=');
      s = {k: 'bind', name, fixed, value: this.expr()};
    } else if (this.is('set')) s = this.set();
    else if (this.opt('return')) s = {k: 'return', value: this.is(';') ? null : this.expr()};
    else if (this.opt('break')) s = {k: 'break'};
    else s = {k: 'expr', value: this.expr()};
    this.need(';');
    return s;
  }
  expr(level = 0) {
    if (level === PRECEDENCE.length) return this.unary();
    let left = this.expr(level + 1);
    for (;;) {
      const op = PRECEDENCE[level].find(o => this.is(o));
      if (!op) return left;
      this.i++;
      left = {k: 'bin', op, left, right: this.expr(level + 1)};
    }
  }
  unary() {
    if (this.opt('!')) return {k: 'not', value: this.unary()};
    if (this.opt('-')) return {k: 'neg', value: this.unary()};
    if (this.opt('take!')) return this.unary();
    if (this.opt('borrow!')) { this.opt('mut'); return this.unary(); }
    return this.postfix();
  }
  args() {
    const args = [];
    this.need('(');
    while (!this.opt(')')) { args.push(this.expr()); if (!this.is(')')) this.need(','); }
    return args;
  }
  postfix() {
    const x = this.t[this.i++];
    let e;
    if (x.k === 'int' || x.k === 'str') e = {k: 'lit', v: x.v};
    else if (x.v === '(' && x.k === 'op') { e = this.expr(); this.need(')'); }
    else if (x.k !== 'word') throw new Error(`unexpected ${x.v}`);
    else if (x.v === 'true' || x.v === 'false') e = {k: 'lit', v: x.v === 'true'};
    else if (x.v === 'new') { const at = this.i; this.type(); e = {k: 'new', name: this.t[at].v, args: this.args()}; }
    else e = {k: 'name', name: x.v};
    for (;;) {
      if (this.opt('.')) e = {k: 'member', of: e, name: this.word()};
      else if (this.is('(')) e = {k: 'call', fn: e, args: this.args()};
      else return e;
    }
  }
}

class Tagged {
  constructor(tag, value) { this.tag = tag; this.value = value; }
  is_ok() { return this.tag === 'Ok'; }
  is_err() { return this.tag === 'Err'; }
  is_some() { return this.tag === 'Some'; }
  is_none() { return this.tag === 'None'; }
  unwrap() {
    if (this.tag === 'Err' || this.tag === 'None') throw new Error(`unwrap of ${this.tag}`);
    return this.value;
  }
  unwrap_or(other) { return this.tag === 'Err' || this.tag === 'None' ? other : this.value; }
}
class AttoArray {
  constructor(items = []) { this.items = items; }
  get size() { return BigInt(this.items.length); }
  get(i) {
    if (i < 0n || i >= this.size) throw new Error(`array index ${i} out of bounds`);
    return this.items[Number(i)];
  }
  get_copy(i) { return i < 0n || i >= this.size ? new Tagged('None') : new Tagged('Some', this.items[Number(i)]); }
  add(value) { this.items.push(value); }
}
const scalars = text => [...text].map(c => BigInt(c.codePointAt(0)));
const RETURN = Symbol('return'), BREAK = Symbol('break');

/** Load one unit. `modules` maps import selectors to already loaded units. */
export function evaluate(source, {modules = {}, onCodepoints = () => {}} = {}) {
  const unit = new Parser(tokenize(source)).unit();
  const STRING = {
    codepoints: s => { const all = scalars(s); onCodepoints(all.length); return new AttoArray(all); },
    split_literal: (s, d) => new AttoArray(s.split(d)),
    contains_literal: (s, d) => s.includes(d),
    starts_with: (s, d) => s.startsWith(d),
    ends_with: (s, d) => s.endsWith(d),
  };
  const globals = new Map(Object.entries({
    Ok: v => new Tagged('Ok', v), Err: v => new Tagged('Err', v), Some: v => new Tagged('Some', v),
    None: new Tagged('None'),
    String: {from_codepoints: a => a.items.every(c => c >= 0n && c <= 0x10ffffn && (c < 0xd800n || c > 0xdfffn))
      ? new Tagged('Ok', a.items.map(c => String.fromCodePoint(Number(c))).join('')) : new Tagged('Err', 'invalid scalar')},
    // BigInt division truncates toward zero, the remainder keeps the sign of the dividend,
    // and both throw on a zero divisor.
    Integer: Object.fromEntries([['div_trunc', (a, b) => a / b], ['rem', (a, b) => a % b]].map(([name, apply]) => [name, (...args) => {
      if (args.length !== 2 || args.some(a => typeof a !== 'bigint')) throw new Error(`Integer.${name} needs two ints`);
      return i64(apply(...args));
    }])),
  }).map(([k, value]) => [k, {value, fixed: true}]));
  for (const {local, from} of unit.imports) {
    if (!Object.hasOwn(modules, from)) throw new Error(`unresolved import ${from}`);
    globals.set(local, {value: modules[from], fixed: true});
  }
  const lookup = (env, name) => {
    for (let e = env; e; e = e.up) if (e.vars.has(name)) return e.vars.get(name);
    throw new Error(`unknown name ${name}`);
  };
  const scope = up => ({vars: new Map(), up});
  const root = {vars: globals, up: null};
  const invoke = (fn, args, self) => {
    if (args.length !== fn.params.length) throw new Error('arity mismatch');
    const env = scope(root);
    if (self) env.vars.set('self', {value: self, fixed: true});
    fn.params.forEach((p, i) => env.vars.set(p, {value: args[i], fixed: true}));
    const r = run(fn.body, env);
    return r && r[0] === RETURN ? r[1] : undefined;
  };
  const construct = (name, args) => {
    if (name === 'Array') { if (args.length) throw new Error('unsupported Array constructor'); return new AttoArray(); }
    const cls = unit.classes.get(name);
    if (!cls) throw new Error(`unknown class ${name}`);
    const required = cls.fields.filter(f => !f.init);
    if (args.length !== required.length) throw new Error(`${name} arity mismatch`);
    const object = Object.create(null, {$fixed: {value: new Set(cls.fields.filter(f => f.fixed).map(f => f.name))}});
    let next = 0;
    for (const f of cls.fields) object[f.name] = f.init ? ev(f.init, root) : args[next++];
    for (const [m, fn] of cls.methods) Object.defineProperty(object, m, {value: (...a) => invoke(fn, a, object)});
    return object;
  };
  const member = (of, name) => {
    if (typeof of === 'string') {
      if (name === 'length') return BigInt(scalars(of).length);
      if (!Object.hasOwn(STRING, name)) throw new Error(`unsupported String.${name}`);
      return (...a) => STRING[name](of, ...a);
    }
    const value = of?.[name];
    if (value === undefined) throw new Error(`unknown member ${name}`);
    return typeof value === 'function' ? value.bind(of) : value;
  };
  const truth = v => { if (typeof v !== 'boolean') throw new Error('condition is not bool'); return v; };
  const same = (a, b) => { if (typeof a !== typeof b || typeof a === 'object') throw new Error('unsupported equality'); return a === b; };
  function ev(e, env) {
    switch (e.k) {
      case 'lit': return typeof e.v === 'bigint' ? i64(e.v) : e.v;
      case 'name': return lookup(env, e.name).value;
      case 'not': return !truth(ev(e.value, env));
      case 'neg': return i64(-ev(e.value, env));
      case 'new': return construct(e.name, e.args.map(a => ev(a, env)));
      case 'member': return member(ev(e.of, env), e.name);
      case 'call': return ev(e.fn, env)(...e.args.map(a => ev(a, env)));
      case 'bin': {
        const a = ev(e.left, env);
        if (e.op === '&&') return truth(a) && truth(ev(e.right, env));
        if (e.op === '||') return truth(a) || truth(ev(e.right, env));
        const b = ev(e.right, env);
        if (e.op === 'eq' || e.op === '==') return same(a, b);
        if (e.op === 'neq' || e.op === '!=') return !same(a, b);
        if (e.op === '+' && typeof a === 'string' && typeof b === 'string') return a + b;
        if (typeof a !== 'bigint' || typeof b !== 'bigint') throw new Error(`${e.op} needs int operands`);
        switch (e.op) {
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          case '>=': return a >= b;
          case '+': return i64(a + b);
          case '-': return i64(a - b);
          case '*': return i64(a * b);
          case '/': return i64(a / b);
          case '&': return a & b;
          case '>>>': return BigInt.asUintN(64, a) >> b;
        }
      }
    }
    throw new Error(`unsupported expression ${e.k}`);
  }
  function assign(target, value, env) {
    if (target.k === 'name') {
      const slot = lookup(env, target.name);
      if (slot.fixed) throw new Error(`cannot rebind ${target.name}`);
      slot.value = value;
    } else if (target.k === 'member') {
      const of = ev(target.of, env);
      if (!of?.$fixed || !(target.name in of) || of.$fixed.has(target.name)) throw new Error(`cannot set field ${target.name}`);
      of[target.name] = value;
    } else throw new Error('unsupported assignment target');
  }
  function run(body, env) {
    for (const s of body) {
      const r = exec(s, env);
      if (r) return r;
    }
    return null;
  }
  function exec(s, env) {
    switch (s.k) {
      case 'expr': ev(s.value, env); return null;
      case 'return': return [RETURN, s.value ? ev(s.value, env) : undefined];
      case 'break': return [BREAK];
      case 'set': assign(s.target, ev(s.value, env), env); return null;
      case 'bind': env.vars.set(s.name, {value: ev(s.value, env), fixed: s.fixed}); return null;
      case 'if':
        for (const [c, arm] of s.arms) if (truth(ev(c, env))) return run(arm, scope(env));
        return run(s.other, scope(env));
      case 'of':
        for (const value of ev(s.items, env).items) {
          const inner = scope(env); inner.vars.set(s.name, {value, fixed: true});
          const r = run(s.body, inner);
          if (r) { if (r[0] === BREAK) break; return r; }
        }
        return null;
      case 'while': case 'for': {
        const outer = scope(env);
        if (s.init) exec(s.init, outer);
        while (truth(ev(s.test, outer))) {
          const r = run(s.body, scope(outer));
          if (r) { if (r[0] === BREAK) break; return r; }
          if (s.step) exec(s.step, outer);
        }
        return null;
      }
    }
    throw new Error(`unsupported statement ${s.k}`);
  }
  // Private functions are visible inside the unit only.
  const exported = {};
  for (const [name, fn] of unit.fns) {
    const call = (...args) => invoke(fn, args.map(a => typeof a === 'number' ? BigInt(a) : a));
    globals.set(name, {value: call, fixed: true});
    if (fn.pub) exported[name] = call;
  }
  return exported;
}

export const load = (path, options) => evaluate(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'), options);
export {AttoArray, I64_MAX, I64_MIN};
