// Runs stdlib/std/json_text_object.atto and its guest fixture from source
// through a host evaluator. This is source evidence, not compiler evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {AttoArray, load} from './support/atto-source-eval.mjs';

const PATH = 'stdlib/std/json_text_object.atto';
const json = load(PATH);
const decode = text => {
  const result = json.decode(text);
  return result.is_ok() ? Object.fromEntries(result.unwrap().entries.items.map(e => [e.key, e.value])) : null;
};
const LIMIT = 65536;
const document = (value, frame = '{"a":""}') => frame.slice(0, 6) + value + frame.slice(6);

test('guest fixture passes and is sensitive to each limit', () => {
  const fixture = module => load('verification/json_text_object.atto', {modules: {'atto.std/json_text_object': module}}).main();
  assert.equal(fixture(json), 0n);
  const err = json.decode('');
  // A decoder that rejects at a given predicate must be caught by the fixture.
  const reject = when => ({...json, decode: text => when(text) ? err : json.decode(text)});
  assert.equal(fixture(reject(t => Buffer.byteLength(t) >= LIMIT)), 31n);
  assert.equal(fixture(reject(t => t.includes('k'.repeat(256)))), 25n);
  assert.equal(fixture(reject(t => t.includes('\u017f'))), 22n);
});

test('size limit is exact in UTF-8 bytes and applies to whitespace', () => {
  for (const [unit, width] of [['x', 1], ['é', 2], ['€', 3], ['😀', 4]]) {
    const count = Math.floor((LIMIT - 8) / width), pad = 'x'.repeat(LIMIT - 8 - count * width);
    const text = document(unit.repeat(count) + pad);
    assert.equal(Buffer.byteLength(text), LIMIT);
    assert.equal(decode(text).a, unit.repeat(count) + pad);
    assert.equal(decode(document(unit.repeat(count) + pad + 'x')), null);
  }
  assert.deepEqual(decode('{}' + ' '.repeat(LIMIT - 2)), {});
  assert.equal(decode('{}' + ' '.repeat(LIMIT - 1)), null);
});

test('oversized input is rejected before it is copied to scalars', () => {
  const copied = [];
  const watched = load(PATH, {onCodepoints: n => copied.push(n)});
  assert.ok(watched.decode('x'.repeat(4 * LIMIT)).is_err());
  assert.deepEqual(copied, []);
  // Within the scalar count but over the byte limit: at most LIMIT scalars.
  assert.ok(watched.decode('😀'.repeat(LIMIT)).is_err());
  assert.deepEqual(copied, [LIMIT]);
});

test('field count and key length limits', () => {
  const fields = n => `{${Array.from({length: n}, (_, i) => `"k${i}":"${i}"`).join()}}`;
  assert.deepEqual(decode(fields(128)), JSON.parse(fields(128)));
  assert.equal(decode(fields(129)), null);
  for (const unit of ['k', 'é', '😀']) {
    assert.ok(decode(`{"${unit.repeat(256)}":""}`), unit);
    assert.equal(decode(`{"${unit.repeat(257)}":""}`), null, unit);
  }
  assert.ok(decode(`{"${'\\u0061'.repeat(256)}":""}`));
});

test('accepts exactly the JSON.parse objects whose values are strings', () => {
  // Deterministic corpus over tokens that exercise escapes and structure.
  const parts = ['{', '}', '"', '"', ':', ',', 'a', '\\', '\\u', '0', 'd83d', 'de00', '0061', ' ', 'n', 'é', '😀', '\n', '"a"', '"b":"c"'];
  let state = 12345, accepted = 0;
  const pick = n => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff, (state >>> 8) % n);
  for (let i = 0; i < 20000; i++) {
    let text = pick(2) ? '{"a":"' : '{';
    for (let n = pick(10); n > 0; n--) text += parts[pick(parts.length)];
    text += pick(2) ? '"}' : '}';
    let want = null;
    try {
      // The reviver-free parse drops duplicates, so count the keys separately.
      const value = JSON.parse(text), flat = Object.entries(value).flat();
      const keys = [...text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:?)/gs)].filter(m => m[1]).length;
      if (flat.every(x => typeof x === 'string' && x.isWellFormed()) && keys === flat.length / 2) want = value;
    } catch { /* invalid JSON must be rejected */ }
    assert.deepEqual(decode(text), want, JSON.stringify(text));
    if (want) accepted++;
  }
  assert.ok(accepted > 500, `only ${accepted} accepted inputs`);
});

test('append_quoted round-trips through JSON.parse and decode', () => {
  const quote = text => {
    const out = new AttoArray();
    json.append_quoted(out, text);
    return String.fromCodePoint(...out.items.map(Number));
  };
  for (let c = 0; c <= 0x10ffff; c += c < 0x300 ? 1 : 997) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const text = `x${String.fromCodePoint(c)}"\\`;
    assert.equal(JSON.parse(quote(text)), text);
    assert.equal(decode(`{"v":${quote(text)}}`).v, text);
  }
});

test('utf8_width agrees with core/unicode for every edge', () => {
  const unicode = load('stdlib/core/unicode.atto');
  for (const c of [-1, 0, 127, 128, 2047, 2048, 55295, 55296, 57343, 57344, 65535, 65536, 1114111, 1114112])
    assert.equal(json.utf8_width(c), unicode.utf8_scalar_width(c), String(c));
});
