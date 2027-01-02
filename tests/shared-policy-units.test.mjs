// Boundary vectors for the units hoisted in sharing plan wave 3, first part.
// They run the real .atto bytes through tests/support/atto-source-eval.mjs,
// a host evaluator, so they are source evidence and not compiler evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {evaluate, load, I64_MAX as MAX, I64_MIN as MIN} from './support/atto-source-eval.mjs';

const EDGES = [MIN, MIN + 1n, -2n, -1n, 0n, 1n, 2n, 3n, 7n, 8n, 9n, 16n, 100n, MAX / 2n, MAX / 2n + 1n, MAX - 1n, MAX];
function* tuples(n, values = EDGES) {
  if (n === 0) { yield []; return; }
  for (const head of values) for (const rest of tuples(n - 1, values)) yield [head, ...rest];
}
const same = (actual, expected, args) => { if (actual !== expected) assert.equal(actual, expected, `args ${args}`); };

test('evaluator fails closed on overflow, unknown syntax, bad rebinding and hidden names', () => {
  const unit = evaluate('pub fnc inc(int a): int { return a + 1; } fnc hidden(): int { return 1; }');
  assert.equal(unit.inc(1), 2n);
  assert.throws(() => unit.inc(MAX), /i64 overflow/);
  assert.equal(unit.hidden, undefined);
  assert.throws(() => evaluate('pub fnc f(): int { spawn x; return 1; }'));
  assert.throws(() => evaluate('pub fnc f(): int { return 1 % 2; }'), /unsupported source/);
  const { div } = evaluate('pub fnc div(int a, int b): int { return Integer.div_trunc(a, b); }');
  for (const [a, b, want] of [[7, 2, 3n], [-7, 2, -3n], [7, -2, -3n], [MIN, 1, MIN]]) assert.equal(div(a, b), want);
  assert.throws(() => div(1, 0), RangeError);
  assert.throws(() => div(MIN, -1), /i64 overflow/);
  assert.throws(() => evaluate('pub fnc f(): int { return Integer.div_trunc(1); }').f(), /needs two ints/);
  assert.throws(() => evaluate('pub fnc f(): int { val int x = 1; set x <- 2; return x; }').f(), /cannot rebind/);
});

test('arena_plan reservation, rewind, tail release, close and generation', () => {
  const u = load('stdlib/core/arena_plan.atto');
  for (const [a, b, c] of tuples(3)) {
    const fits = a >= 0n && b >= 0n && a <= c && a + b <= c;
    same(u.arena_reservation_end(a, b, c), fits ? a + b : -1n, [a, b, c]);
    for (const loans of [-1n, 0n, 1n]) {
      same(u.arena_rewind_target(a, b, c, loans), a >= 0n && a <= b && b <= c && loans === 0n ? a : -1n, [a, b, c, loans]);
      for (const cap of [c - 1n, c, MAX]) if (cap >= MIN) {
        same(u.arena_tail_release_valid(a, b, c, cap, loans),
          a >= 0n && b > 0n && c >= 0n && c <= cap && loans === 0n && a + b === c, [a, b, c, cap, loans]);
      }
    }
  }
  for (const [a, b] of tuples(2)) same(u.arena_plan_next_generation(a, b), a >= 1n && a < b ? a + 1n : -1n, [a, b]);
  assert.equal(u.arena_can_close(0, 0, 0), true);
  for (const args of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0]]) assert.equal(u.arena_can_close(...args), false);
});

test('capacity_plan growth stays between required and limit', () => {
  const u = load('stdlib/core/capacity_plan.atto');
  for (const [cap, need, limit] of tuples(3)) {
    const valid = cap >= 0n && need >= 0n && cap <= limit && need <= limit;
    const got = u.next_capacity(cap, need, limit);
    if (!valid) same(got, -1n, [cap, need, limit]);
    else if (need <= cap) same(got, cap, [cap, need, limit]);
    else assert.ok(got >= need && got <= limit, `args ${[cap, need, limit]}`);
    same(u.reservation_fits(cap, need, limit), cap >= 0n && need >= 0n && cap <= limit && cap + need <= limit, [cap, need, limit]);
  }
  for (const [args, want] of [[[0, 1, 100], 8n], [[0, 1, 5], 5n], [[0, 9, 100], 9n], [[8, 9, 16], 16n],
    // Past half of the limit, growth is exactly what the caller asked for.
    [[9, 10, 16], 10n]]) assert.equal(u.next_capacity(...args), want, String(args));
});

test('vec_growth preserves geometric capacity policy with a caller-selected minimum', () => {
  const unit = load('stdlib/core/vec_growth.atto');
  // Arbitrary-precision oracle: grow without a checked-i64 guard, then clamp.
  // This also checks the result when the next doubling would overflow int.
  const expected = (current, needed, limit, minimum) => {
    if (current < 0n || needed < 0n || limit < 0n || minimum <= 0n || current > limit || needed > limit) return -1n;
    if (needed <= current) return current;
    let capacity = current < minimum ? minimum : current;
    while (capacity < needed) capacity *= 2n;
    return capacity > limit ? limit : capacity;
  };
  const edges = [...EDGES, 4n];
  let checks = 0;
  for (const args of tuples(4, edges)) {
    same(unit.next_capacity(...args), expected(...args), args);
    checks++;
  }
  assert.equal(checks, 104976);
  assert.equal(unit.next_capacity(0, 1, 64, 4), 4n);
  assert.equal(unit.next_capacity(0, 1, 64, 16), 16n);
  assert.equal(unit.next_capacity(0, 3, 3, 16), 3n);
  assert.equal(unit.next_capacity(1, MAX, MAX, 4), MAX);
  assert.equal(unit.next_capacity(MAX, MAX, MAX, 0), -1n);
  assert.equal(unit.next_capacity(MAX / 2n + 1n, MAX / 2n + 2n, MAX, 16), MAX);
  assert.equal(unit.next_capacity(MAX / 2n, MAX / 2n + 1n, MAX, 4), MAX - 1n);
  console.log(`VEC_GROWTH_SOURCE_ORACLE checks=${checks + 7}`);

  // The evaluator admits scalar functions but has no generic ownership model.
  // Project the exact canonical adapter declaration and import from Vec so
  // its Option mapping and choice of minimum are still checked here.
  const source = readFileSync(new URL('../stdlib/alloc/policy/vec.atto', import.meta.url), 'utf8');
  const importLine = source.match(/^import module vec_growth from core\.vec_growth;$/m)?.[0];
  const start = source.indexOf('  pub fnc next_capacity(');
  const end = source.lastIndexOf('\nend');
  assert.ok(importLine && start >= 0 && end > start);
  const adapter = evaluate(`${importLine}\ndefine module alloc_vec as\n${source.slice(start, end)}\nend`,
    {modules: {'core.vec_growth': unit}});
  let adapterChecks = 0;
  for (const args of tuples(3, edges)) {
    const want = expected(...args, 4n);
    const result = adapter.next_capacity(...args);
    assert.equal(result.is_some(), want >= 0n);
    same(result.unwrap_or(-1n), want, args);
    adapterChecks++;
  }
  assert.equal(adapterChecks, 5832);
  console.log(`VEC_GROWTH_SCALAR_ADAPTER_SOURCE_ORACLE cases=${adapterChecks}`);
});

test('budget_growth_v2 charges the old and new allocation together', () => {
  const u = load('stdlib/core/budget_growth_v2.atto');
  const values = [MIN, -1n, 0n, 1n, 2n, 8n, 9n, 16n, MAX / 2n + 1n, MAX - 1n, MAX];
  for (const [len, cap, extra, lim, budget] of tuples(5, values)) {
    const args = [len, cap, extra, lim, budget], need = len + extra;
    const valid = len >= 0n && cap >= len && extra >= 0n && lim >= cap && budget >= cap && need <= lim;
    const got = u.plan(...args);
    if (!valid || (need > cap && need > budget - cap)) same(got, -1n, args);
    else if (need <= cap) same(got, cap, args);
    else assert.ok(got >= need && got <= lim && cap + got <= budget, `args ${args}`);
  }
  assert.equal(u.plan(8, 8, 1, 100, 100), 16n);
  assert.equal(u.plan(9, 9, 1, 16, 100), 16n);
  assert.equal(u.plan(8, 8, 1, 100, 20), 12n);
});

test('index_bounds slices and strides never overflow', () => {
  const u = load('stdlib/core/index_bounds.atto');
  for (const [a, b] of tuples(2)) same(u.valid_index(a, b), a >= 0n && a < b, [a, b]);
  for (const [off, count, len] of tuples(3)) {
    same(u.valid_slice(off, count, len), off >= 0n && count >= 0n && off + count <= len, [off, count, len]);
  }
  for (const [off, stride, count, len] of tuples(4, [MIN, -1n, 0n, 1n, 2n, 3n, 8n, 9n, MAX - 1n, MAX])) {
    const want = off >= 0n && stride > 0n && count >= 0n && len >= 0n && off <= len &&
      (count === 0n || off + stride * (count - 1n) < len);
    same(u.valid_strided_slice(off, stride, count, len), want, [off, stride, count, len]);
  }
});

test('slice and index_bounds admit the same ranges', () => {
  // The evaluator has no arrays, so it gets the functions before the first of those.
  const source = readFileSync(new URL('../stdlib/core/slice.atto', import.meta.url), 'utf8');
  const slice = evaluate(source.slice(0, source.indexOf('  pub fnc is_empty')) + 'end\n'), bounds = load('stdlib/core/index_bounds.atto');
  for (const [off, count, len] of tuples(3)) {
    same(slice.valid_range(off, count, len), bounds.valid_slice(off, count, len), [off, count, len]);
  }
  for (const [a, b] of tuples(2)) same(slice.valid_index(a, b), bounds.valid_index(a, b), [a, b]);
});

const utf8Bytes = c => c < 0 || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff) ? -1n : BigInt(Buffer.byteLength(String.fromCodePoint(c)));
const SCALAR_EDGES = [-1, 0, 127, 128, 2047, 2048, 55295, 55296, 57343, 57344, 65535, 65536, 1114111, 1114112];

test('utf8_width_v1 and its core counterparts agree', () => {
  const u = load('stdlib/core/utf8_width_v1.atto'), unicode = load('stdlib/core/unicode.atto');
  for (const c of SCALAR_EDGES) {
    assert.equal(u.scalar_width(c), utf8Bytes(c), String(c));
    assert.equal(unicode.utf8_scalar_width(c), utf8Bytes(c), String(c));
  }
  const bytes = load('stdlib/core/byte_bounds.atto');
  for (const v of [-1, 0, 255, 256]) {
    assert.equal(u.is_octet(v), v >= 0 && v <= 255);
    assert.equal(bytes.byte_u8_valid(v), u.is_octet(v));
  }
});

test('other intentional duplicates keep one meaning', () => {
  const capacity = load('stdlib/core/capacity_plan.atto'), budget = load('stdlib/core/byte_budget.atto');
  const reactive = load('stdlib/core/reactive.atto'), index = load('stdlib/core/index_bounds.atto');
  const bytes = load('stdlib/core/byte_bounds.atto');
  for (const [a, b, c] of tuples(3)) {
    const fits = capacity.reservation_fits(a, b, c);
    same(budget.can_fit_bytes(a, b, c), fits, [a, b, c]);
    same(reactive.reactive_fits(a, c, b), fits, [a, b, c]);
    same(bytes.byte_range_valid(c, a, b), index.valid_slice(a, b, c), [a, b, c]);
  }
});

test('html_text_width_v1 matches the escaped text it sizes', () => {
  const u = load('stdlib/core/html_text_width_v1.atto');
  const escaped = {0: '\ufffd', 34: '&quot;', 38: '&amp;', 39: '&#39;', 60: '&lt;', 62: '&gt;'};
  for (let octet = -1; octet <= 256; octet++) {
    const want = octet < 0 || octet > 255 ? -1n : BigInt(octet in escaped ? Buffer.byteLength(escaped[octet]) : 1);
    assert.equal(u.octet_width(octet), want, String(octet));
    for (const [used, cap] of tuples(2)) {
      same(u.checked_step(used, cap, octet), want > 0n && used >= 0n && used + want <= cap ? used + want : -1n, [used, cap, octet]);
    }
  }
});

test('bounds intervals and clamping at i64 extremes', () => {
  const u = load('stdlib/alloc/bounds.atto');
  for (const [v, lo, hi] of tuples(3)) {
    same(u.contains_int(v, lo, hi), v >= lo && v <= hi, [v, lo, hi]);
    const clamped = u.clamp_int(v, lo, hi);
    same(clamped.is_err(), lo > hi, [v, lo, hi]);
    if (lo <= hi) same(clamped.unwrap(), v < lo ? lo : v > hi ? hi : v, [v, lo, hi]);
    same(u.valid_int_bounds(lo, hi), lo <= hi, [lo, hi]);
  }
  for (const [a, b, c, d] of tuples(4, [MIN, -1n, 0n, 1n, 2n, MAX])) {
    same(u.overlaps_int(a, b, c, d), a <= b && c <= d && (a > c ? a : c) <= (b < d ? b : d), [a, b, c, d]);
  }
});

test('dense_index round-trips the full unsigned range edges', () => {
  const u = load('stdlib/alloc/dense_index.atto');
  for (const i of [0n, 1n, 4294967293n, 4294967294n]) {
    assert.equal(u.encode32(i).unwrap(), i + 1n);
    assert.equal(u.decode32(i + 1n).unwrap(), i);
  }
  for (const i of [MIN, -1n, 4294967295n, MAX]) assert.ok(u.encode32(i).is_err(), String(i));
  for (const w of [MIN, -1n, 4294967296n, MAX]) assert.ok(u.decode32(w).is_err(), String(w));
  assert.equal(u.decode32(0).unwrap(), -1n);
  assert.equal(u.is_null_word(0), true);
  assert.equal(u.is_null_word(1), false);
});

test('layout_policy offsets are aligned, in range and disjoint for every kind', () => {
  const u = load('stdlib/alloc/layout_policy.atto');
  for (const kind of [1, 2, 3]) for (const rows of [0, 1, 5]) for (const fields of [1, 3])
    for (const size of [1, 4]) for (const align of [size, 16]) for (const lanes of kind === 3 ? [1, 4] : [1]) {
      const shape = [kind, rows, fields, size, align, lanes];
      const length = Number(u.byte_length(...shape).unwrap()), used = new Set();
      assert.equal(length % align, 0, String(shape));
      for (let row = 0; row < rows; row++) for (let field = 0; field < fields; field++) {
        const at = Number(u.byte_offset(...shape, row, field).unwrap());
        assert.ok(at >= 0 && at + size <= length && at % size === 0, String(shape));
        for (let b = at; b < at + size; b++) { assert.ok(!used.has(b), String(shape)); used.add(b); }
      }
      assert.ok(u.byte_offset(...shape, rows, 0).is_err());
      assert.ok(u.byte_offset(...shape, 0, fields).is_err());
    }
  // The largest admitted shape must not leave i64.
  assert.ok(u.byte_length(3, 1000000, 1024, 256, 4096, 1024).is_ok());
  assert.ok(u.byte_offset(3, 1000000, 1024, 256, 4096, 1024, 999999, 1023).is_ok());
  for (const bad of [[0, 1, 1, 1, 1, 1], [4, 1, 1, 1, 1, 1], [1, -1, 1, 1, 1, 1], [1, 1000001, 1, 1, 1, 1], [1, 1, 0, 1, 1, 1],
    [1, 1, 1025, 1, 1, 1], [1, 1, 1, 3, 4, 1], [1, 1, 1, 8, 4, 1], [1, 1, 1, 1, 8192, 1], [1, 1, 1, 1, 1, 2], [3, 1, 1, 1, 1, 3]])
    assert.ok(u.byte_length(...bad).is_err(), String(bad));
});

const wire = load('stdlib/std/http_wire.atto');
const head = (target = '/', host = 'localhost', extra = '') => `GET ${target} HTTP/1.1\r\nHost: ${host}\r\n${extra}\r\n`;

test('http_wire admits ordinary bodyless requests', () => {
  const ok = wire.parse_head(head('/a/b?c=d&e=%20', 'example.com:8080')).unwrap();
  assert.deepEqual([ok.method, ok.target, ok.host, ok.keep_alive], ['GET', '/a/b?c=d&e=%20', 'example.com:8080', true]);
  assert.equal(wire.parse_head(head('/', 'a', 'Connection: close\r\n')).unwrap().keep_alive, false);
  for (const host of ['127.0.0.1', '[::1]:80', 'a_b-c.example']) assert.equal(wire.parse_head(head('/', host)).unwrap().host, host);
});

test('http_wire rejects every target scalar outside visible ASCII, and #', () => {
  for (let c = 0; c <= 0x17f; c++) {
    const admitted = c >= 33 && c <= 126 && c !== 35;
    assert.equal(wire.parse_head(head(`/a${String.fromCodePoint(c)}b`)).is_ok(), admitted, `U+${c.toString(16)}`);
  }
  for (const target of ['a', '//a', '/\u2028', '/😀', '*']) assert.ok(wire.parse_head(head(target)).is_err(), target);
});

test('http_wire restricts Host to name, address and port characters', () => {
  for (let c = 0; c <= 0x17f; c++) {
    const text = String.fromCodePoint(c);
    assert.equal(wire.parse_head(head('/', `a${text}b`)).is_ok(), /^[A-Za-z0-9.:_[\]-]$/.test(text), `U+${c.toString(16)}`);
  }
  assert.ok(wire.parse_head(head('/', '')).is_err());
});

test('http_wire rejects framing, duplicates, other methods and pipelining', () => {
  for (const extra of ['Host: b\r\n', 'host: b\r\n', 'Content-Length: 1\r\n', 'Transfer-Encoding: chunked\r\n',
    'Connection: close\r\nConnection: close\r\n', 'Connection: keep-alive\r\nConnection: close\r\n'])
    assert.ok(wire.parse_head(head('/', 'a', extra)).is_err(), extra);
  assert.ok(wire.parse_head(head() + head()).is_err());
  assert.ok(wire.parse_head(head().slice(0, -2)).is_err());
  assert.ok(wire.parse_head('POST / HTTP/1.1\r\nHost: a\r\n\r\n').is_err());
  assert.ok(wire.parse_head('GET / HTTP/1.0\r\nHost: a\r\n\r\n').is_err());
  assert.ok(wire.parse_head('GET / HTTP/1.1\r\nConnection: close\r\n\r\n').is_err());
});

test('http_wire has one source in this repository', () => {
  assert.equal(existsSync(new URL('../library/ores.std/http_wire.atto', import.meta.url)), false);
});
