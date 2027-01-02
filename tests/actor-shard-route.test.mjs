// Host checks for the shared actor-per-key shard routing contract
// (stdlib/core/shard_route.atto, contracts/v1/actor-shard/).
//
// Two independent derivations are compared against the vendored goldens:
//   1. a BigInt reference: (big-endian 256-bit digest) mod count;
//   2. the module's OWN SOURCE TEXT, evaluated by a minimal interpreter for
//      the scalar subset it uses, with checked signed-64-bit arithmetic (any
//      intermediate outside [-2^63, 2^63) fails the test).
// This is host evidence, not compiled-guest evidence: each backend must
// still compile and run the module against the same vector file.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const SRC_URL = new URL('../stdlib/core/shard_route.atto', import.meta.url);
const VEC_URL = new URL('../contracts/v1/actor-shard/shard-index-vectors-v1.json', import.meta.url);
const VEC_BYTES = readFileSync(VEC_URL);
const VEC = JSON.parse(VEC_BYTES.toString('utf8'));
const VEC_SHA256 = 'f67062a5c35f230aae42750acfcf5f264fec131d8fd160b05bab2a7ae9e926fd';

// ---- minimal evaluator for the shard_route.atto subset --------------------
const I64_MIN = -(1n << 63n), I64_MAX = (1n << 63n) - 1n;
function checked(v) {
  if (typeof v === 'bigint' && (v < I64_MIN || v > I64_MAX)) throw new Error(`i64 overflow: ${v}`);
  return v;
}

function tokenize(src) {
  const body = src.replace(/\/\/[^\n]*/g, '');
  const re = /\s*(\d+|[A-Za-z_][A-Za-z0-9_]*|->|>=|<=|==|!=|&&|\|\||[-+*\/&<>(){},;=:.])/gy;
  const out = [];
  let m;
  re.lastIndex = 0;
  while (re.lastIndex < body.length) {
    if (/^\s*$/.test(body.slice(re.lastIndex))) break;
    m = re.exec(body);
    if (!m) throw new Error(`unexpected input at ${body.slice(re.lastIndex, re.lastIndex + 20)}`);
    out.push(m[1]);
  }
  return out;
}

function parseModule(src) {
  const t = tokenize(src);
  let i = 0;
  const peek = () => t[i], next = () => t[i++];
  const eat = (x) => { const v = next(); if (v !== x) throw new Error(`expected ${x}, got ${v} at token ${i}`); return v; };
  const fns = new Map();

  // precedence climbing; levels low -> high
  const LEVELS = [['||'], ['&&'], ['==', '!=', '<', '<=', '>', '>='], ['&'], ['+', '-'], ['*', '/']];
  function primary() {
    const tok = next();
    if (tok === '(') { const e = expr(0); eat(')'); return e; }
    if (/^\d+$/.test(tok)) return {k: 'lit', v: BigInt(tok)};
    if (tok === 'true' || tok === 'false') return {k: 'bool', v: tok === 'true'};
    if (tok === '-') return {k: 'neg', e: primary()};
    if (/^[A-Za-z_]/.test(tok)) {
      // Only whole-number division is named with a dot.
      const name = peek() === '.' ? `${tok}${next()}${next()}` : tok;
      if (peek() === '(') {
        next();
        const args = [];
        while (peek() !== ')') { args.push(expr(0)); if (peek() === ',') next(); }
        eat(')');
        return {k: 'call', f: name, args};
      }
      return {k: 'var', n: name};
    }
    throw new Error(`bad primary ${tok}`);
  }
  function expr(level) {
    if (level === LEVELS.length) return primary();
    let lhs = expr(level + 1);
    while (LEVELS[level].includes(peek())) { const op = next(); lhs = {k: 'bin', op, l: lhs, r: expr(level + 1)}; }
    return lhs;
  }
  function block(end) {
    const stmts = [];
    while (peek() !== end) {
      const tok = next();
      if (tok === 'val') { const n = next(); eat('='); stmts.push({k: 'val', n, e: expr(0)}); eat(';'); }
      else if (tok === 'return') { stmts.push({k: 'ret', e: expr(0)}); eat(';'); }
      else if (tok === 'if') { const c = expr(0); eat('do'); const body = block('fi'); eat('fi'); stmts.push({k: 'if', c, body}); }
      else throw new Error(`unsupported statement ${tok}`);
    }
    return stmts;
  }
  while (i < t.length) {
    let pub = false;
    if (peek() === 'pub') { next(); pub = true; }
    eat('fnc');
    const name = next();
    eat('(');
    const params = [];
    while (peek() !== ')') { eat('int'); params.push(next()); if (peek() === ',') next(); }
    eat(')'); eat('->'); next(); eat('{');
    const body = block('}'); eat('}');
    fns.set(name, {pub, params, body});
  }
  return fns;
}

function makeRunner(fns) {
  function ev(e, env) {
    switch (e.k) {
      case 'lit': return e.v;
      case 'bool': return e.v;
      case 'var': if (!env.has(e.n)) throw new Error(`unbound ${e.n}`); return env.get(e.n);
      case 'neg': return checked(-ev(e.e, env));
      case 'call': {
        const args = e.args.map(a => ev(a, env));
        if (e.f !== 'Integer.div_trunc') return call(e.f, args);
        // BigInt division truncates, as div_trunc does.
        if (e.args[1].k !== 'lit' || args[1] === 0n) throw new Error('non-literal divisor');
        return args[0] / args[1];
      }
      case 'bin': {
        if (e.op === '&&') return ev(e.l, env) && ev(e.r, env);
        if (e.op === '||') return ev(e.l, env) || ev(e.r, env);
        const a = ev(e.l, env), b = ev(e.r, env);
        switch (e.op) {
          case '+': return checked(a + b);
          case '-': return checked(a - b);
          case '*': return checked(a * b);
          // `/` on two ints is a double in Atto, which a shard index must not use.
          case '/': throw new Error('int / int gives a double');
          case '&': return a & b;
          case '==': return a === b;
          case '!=': return a !== b;
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          case '>=': return a >= b;
        }
      }
    }
    throw new Error(`bad expr ${e.k}`);
  }
  function run(stmts, env) {
    for (const s of stmts) {
      if (s.k === 'val') { if (env.has(s.n)) throw new Error(`rebinding ${s.n}`); env.set(s.n, ev(s.e, env)); }
      else if (s.k === 'ret') return {v: ev(s.e, env)};
      else if (s.k === 'if') { if (ev(s.c, env) === true) { const r = run(s.body, env); if (r) return r; } }
    }
    return null;
  }
  function call(name, args) {
    const f = fns.get(name);
    if (!f) throw new Error(`unknown function ${name}`);
    assert.equal(args.length, f.params.length, name);
    const r = run(f.body, new Map(f.params.map((p, k) => [p, args[k]])));
    if (!r) throw new Error(`${name} fell off the end`);
    return r.v;
  }
  return call;
}

const SRC = readFileSync(SRC_URL, 'utf8');
const FNS = parseModule(SRC);
const call = makeRunner(FNS);

// ---- references ------------------------------------------------------------
const words = (hex) => Array.from({length: 8}, (_, k) => BigInt('0x' + hex.slice(8 * k, 8 * k + 8)));
const bigRef = (hex, n) => Number(BigInt('0x' + hex) % BigInt(n));
const guest = (hex, n) => call('shard_index_v1', [BigInt(n), ...words(hex)]);

test('vendored vectors are the pinned conformance bytes', () => {
  assert.equal(createHash('sha256').update(VEC_BYTES).digest('hex'), VEC_SHA256);
  assert.equal(VEC.algorithm, 'unsigned-big-endian-256-bit-digest-modulo-fixed-virtual-shard-count');
  assert.equal(VEC.vectors.length, 13);
  assert.equal(VEC.counts.length, 12);
});

test('BigInt reference reproduces every golden index', () => {
  for (const v of VEC.vectors)
    VEC.counts.forEach((n, k) => assert.equal(bigRef(v.sha256, n), v.indices[k], `${v.id} mod ${n}`));
});

test('shard_route.atto source text reproduces every golden index (checked i64)', () => {
  let cases = 0;
  for (const v of VEC.vectors)
    VEC.counts.forEach((n, k) => { assert.equal(guest(v.sha256, n), BigInt(v.indices[k]), `${v.id} mod ${n}`); cases++; });
  assert.equal(cases, 156);
});

test('streaming fold_word composes to the full index', () => {
  for (const v of VEC.vectors) for (const n of VEC.counts) {
    let r = 0n;
    for (const w of words(v.sha256)) r = call('shard_index_fold_word_v1', [r, w, BigInt(n)]);
    assert.equal(r, guest(v.sha256, n));
  }
});

test('randomized digests and counts agree with BigInt (incl. 2^31-1 and powers of two)', () => {
  let s = 0x5eed5eedn;
  const rnd = () => { s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n); return s >> 32n; };
  const counts = [1, 2, 3, 255, 256, 65536, 2147483647, 2147483646, 1073741824, 999983];
  for (let i = 0; i < 400; i++) {
    const hex = Array.from({length: 8}, () => rnd().toString(16).padStart(8, '0')).join('');
    const n = i < counts.length * 10 ? counts[i % counts.length] : Number(rnd() % 2147483647n) + 1;
    assert.equal(guest(hex, n), BigInt(bigRef(hex, n)), `${hex} mod ${n}`);
  }
});

test('fails closed on out-of-range inputs', () => {
  const z = Array(8).fill(0n);
  for (const n of [0n, -1n, 2147483648n]) assert.equal(call('shard_index_v1', [n, ...z]), -1n, `count ${n}`);
  for (let k = 0; k < 8; k++) for (const bad of [-1n, 4294967296n]) {
    const w = z.slice(); w[k] = bad;
    assert.equal(call('shard_index_v1', [7n, ...w]), -1n, `word ${k}=${bad}`);
  }
  assert.equal(call('shard_index_fold_word_v1', [7n, 0n, 7n]), -1n);   // r == count
  assert.equal(call('shard_index_fold_word_v1', [-1n, 0n, 7n]), -1n);
  assert.equal(call('shard_index_fold_word_v1', [0n, 4294967296n, 7n]), -1n);
  assert.equal(call('shard_count_valid', [1n]), true);
  assert.equal(call('shard_count_valid', [2147483647n]), true);
});

test('negative controls: mutated algorithms miss the goldens', () => {
  const miss = (f) => VEC.vectors.some(v => VEC.counts.some((n, k) => f(v.sha256, n) !== v.indices[k]));
  // signed-octet mutation (Java byte without toUnsignedInt)
  assert.ok(miss((hex, n) => { let r = 0; for (let k = 0; k < 64; k += 2) { let b = parseInt(hex.slice(k, k + 2), 16); if (b > 127) b -= 256; r = Number(((BigInt(r) * 256n + BigInt(b)) % BigInt(n) + BigInt(n)) % BigInt(n)); } return r; }));
  // little-endian digest
  assert.ok(miss((hex, n) => bigRef(hex.match(/../g).reverse().join(''), n)));
  // only the low 64 bits
  assert.ok(miss((hex, n) => bigRef(hex.slice(48), n)));
  // the ladder with one fewer rung (no count*128 step) under-reduces: the
  // remainder escapes [0, count) and either mismatches or overflows i64
  const mutant = SRC.replace('val x1 = sub_if_ge(x0, count * 128);', 'val x1 = x0;');
  assert.notEqual(mutant, SRC);
  const shortCall = makeRunner(parseModule(mutant));
  const detected = (v, n, k) => { try { return shortCall('shard_index_v1', [BigInt(n), ...words(v.sha256)]) !== BigInt(v.indices[k]); } catch { return true; } };
  assert.ok(VEC.vectors.some(v => VEC.counts.some((n, k) => detected(v, n, k))));
});

test('placement fencing admits only the current epoch', () => {
  assert.equal(call('shard_placement_accepts', [3n, 3n]), true);
  assert.equal(call('shard_placement_accepts', [2n, 3n]), false);
  assert.equal(call('shard_placement_accepts', [0n, 0n]), false);
});

test('module stays in the portable subset', () => {
  const code = SRC.replace(/\/\/[^\n]*/g, '');
  for (const f of ['shard_count_valid', 'shard_index_fold_word_v1', 'shard_index_v1', 'shard_placement_accepts'])
    assert.ok(FNS.get(f)?.pub, f);
  assert.doesNotMatch(code, /\/\s*[A-Za-z_(]/, 'variable divisor');
  assert.doesNotMatch(code, /(?<!\|)\|(?!\|)/, 'bitwise |');
  assert.doesNotMatch(code, /<<|>>/, 'shift');
  assert.doesNotMatch(code, /\bmut\b|\bwhile\b|\bfor\b/, 'loops / mutation');
});
