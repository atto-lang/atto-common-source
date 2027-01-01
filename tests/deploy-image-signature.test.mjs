// Image signatures: every vector is checked with Node's ECDSA and with the curve
// arithmetic below, which shares no code with it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];
const mod = (a, m) => ((a % m) + m) % m;
const power = (b, e, m) => { let r = 1n; for (b = mod(b, m); e > 0n; e >>= 1n, b = b * b % m) if (e & 1n) r = r * b % m; return r; };
const inverse = (a, m) => power(a, m - 2n, m);
const add = (a, b) => {
  if (!a || !b) return a ?? b;
  if (a[0] === b[0] && mod(a[1] + b[1], P) === 0n) return null;
  const slope = a[0] === b[0] ? (3n * a[0] * a[0] - 3n) * inverse(2n * a[1], P) : (b[1] - a[1]) * inverse(b[0] - a[0], P);
  const x = mod(slope * slope - a[0] - b[0], P);
  return [x, mod(slope * (a[0] - x) - a[1], P)];
};
const times = (k, point) => { let sum = null; for (; k > 0n; k >>= 1n, point = add(point, point)) if (k & 1n) sum = add(sum, point); return sum; };

const number = (hex) => BigInt('0x' + hex);
const signed = (digest, cohort) => Buffer.concat([Buffer.from(`atto-actor-image/1\nsha256\t${digest}\ncohort\t`), Buffer.from(cohort, 'hex'), Buffer.from('\n')]);
const keyOf = (hex) => {
  const [x, y] = [number(hex.slice(2, 66)), number(hex.slice(66))];
  return x < P && y < P && mod(y * y - (x * x * x - 3n * x + B), P) === 0n ? [x, y] : null;
};
const accepts = (key, text, signature) => {
  const point = keyOf(key), r = number(signature.slice(0, 64)), s = number(signature.slice(64));
  if (!point || r === 0n || s === 0n || r >= N || s >= N) return false;
  const e = number(createHash('sha256').update(text).digest('hex')), w = inverse(s, N);
  const sum = add(times(e * w % N, G), times(r * w % N, point));
  return sum !== null && sum[0] % N === r;
};
const nodeAccepts = (key, text, signature) => {
  const part = (from) => Buffer.from(key.slice(from, from + 64), 'hex').toString('base64url');
  let publicKey;
  try { publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: part(2), y: part(66) } }); } catch { return false; }
  return verify('sha256', text, { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'hex'));
};

const rows = readFileSync(new URL('../contracts/v1/hot-deploy/image-signature-vectors-v1.txt', import.meta.url), 'utf8')
  .split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(' '));

test('the image signature vectors hold in two independent checks', () => {
  assert.equal(rows.length, 24);
  assert.equal(new Set(rows.map(([name]) => name)).size, rows.length);
  for (const [name, key, cohort, digest, signature, accepted, ...rest] of rows) {
    assert.deepEqual(rest, []);
    assert.match(key, /^04[0-9a-f]{128}$/, name);
    assert.match(digest, /^[0-9a-f]{64}$/, name);
    assert.match(signature, /^[0-9a-f]{128}$/, name);
    const text = signed(digest, cohort);
    assert.equal(accepts(key, text, signature), accepted === '1', name);
    assert.equal(nodeAccepts(key, text, signature), accepted === '1', `${name} (node)`);
  }
});

test('the vectors say what their names say', () => {
  const by = Object.fromEntries(rows.map((row) => [row[0], row]));
  for (const [name, , , , , accepted] of rows) assert.equal(accepted, name.startsWith('good') ? '1' : '0', name);
  assert.equal(keyOf(by['key-not-on-curve'][1]), null);
  // A wrong text, and not a broken signature, is why these are refused.
  const [, key, cohort, digest] = by.good;
  const whole = signed(digest, cohort).toString();
  for (const [name, text] of [['digest-signed-alone', digest], ['no-version-line', whole.slice(whole.indexOf('\n') + 1)], ['no-last-newline', whole.slice(0, -1)]])
    assert(accepts(key, Buffer.from(text), by[name][4]), name);
});
