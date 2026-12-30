import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

// Host reference only: already resolved fields, not source parsing or guest expansion.
const pkg = 'org.example/payments';
const routine = 'payments::process(int)';
const path = 'src/pay.atto';
const rawUuid = Buffer.from('00112233445586778899aabbccddeeff', 'hex');
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
function bytes(x) {
  if (Buffer.isBuffer(x)) return x;
  if (typeof x === 'number') return u32(x);
  if (typeof x !== 'string' || !x.isWellFormed()) throw new TypeError('invalid field');
  return Buffer.from(x, 'utf8');
}
function encode(domain, packageId, fields) {
  if (!packageId || !domain) throw new TypeError('missing identity');
  return Buffer.concat([Buffer.from('atto.source-id.v1\0'), ...[domain, packageId, ...fields].flatMap(x => { const b = bytes(x); return [u32(b.length), b]; })]);
}
function uuid(domain, packageId, fields) {
  const b = createHash('sha256').update(encode(domain, packageId, fields)).digest().subarray(0, 16);
  b[6] = (b[6] & 15) | 128;
  b[8] = (b[8] & 63) | 128;
  const h = b.toString('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
const vectors = [
  ['named', ['payment-service'], '9fd6bb63-2df4-8bfb-b422-f118b04c466d'],
  ['named-ns', ['ab','c'], 'e231a104-7da9-8e91-aea8-28571a236324'],
  ['named-ns', ['a','bc'], '62ed4e22-7529-8b95-bc01-af36ca9e4853'],
  ['file', [path], '573406fc-0622-813b-86d0-874dd2cabd15'],
  ['routine', [routine], 'b6cea729-7a41-822b-bc21-a4668d0d131e'],
  ['type', ['payments::Payment'], 'eda960af-0a78-8fb9-9ff6-612d60992bc6'],
  ['trace-site', [path,routine,42,16,Buffer.alloc(0)], '80c20539-e7e3-8dc8-a9e1-e2bf3320bc9c'],
  ['trace-site', [path,routine,42,17,Buffer.alloc(0)], '5897533f-9314-84a7-8deb-7cc698ae124d'],
  ['trace-site', [path,routine,42,16,Buffer.concat([u32(0),u32(1)])], '5a47160c-140a-8c28-b170-799708f1f2d4'],
  ['trace-site-explicit', ['pay.atto',rawUuid,path,42,16,Buffer.alloc(0)], '0791b872-a10a-8fd9-91ac-4d52d77bf889'],
  ['trace-label', [routine,'échec'], '6b183502-7e64-8369-80c1-2e0c50460a7e'],
  ['trace-label-explicit', ['payments.process','payment-failed'], 'af397159-6896-82f2-93f6-5e8b1c720966'],
  ['trace-label-file', ['pay.atto',rawUuid,'payment-failed'], '2269e4e9-8cc0-8ba7-9435-2c5d6e0209fe'],
  ['trace-label', [routine,'e\u0301chec'], 'b1b27f51-7b6c-86d0-b48f-39d99f2850eb'],
];
for (const [i,[domain,fields,expected]] of vectors.entries()) test(`known answer ${i+1}: ${domain}`, () => {
  const actual = uuid(domain,pkg,fields);
  assert.equal(actual,expected);
  assert.match(actual,/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
test('bounded framing injectivity: all pairs of binary strings up to 5 bytes', () => {
  const fields = [Buffer.alloc(0)];
  for (let n=1;n<=5;n++) for(let v=0;v<2**n;v++) fields.push(Buffer.from(Array.from({length:n},(_,i)=>(v>>i)&1)));
  const seen = new Set();
  for(const a of fields) for(const b of fields) {
    const h = encode('named-ns',pkg,[a,b]).toString('hex');
    assert(!seen.has(h)); seen.add(h);
  }
  assert.equal(seen.size,3969);
});
test('package and domain separation', () => {
  assert.notEqual(uuid('named',pkg,['x']),uuid('named','other/package',['x']));
  assert.notEqual(uuid('named',pkg,['x']),uuid('file',pkg,['x']));
});
test('invalid primitive fields', () => {
  assert.throws(()=>encode('named','',['x']));
  assert.throws(()=>encode('named',pkg,['\ud800']));
  assert.throws(()=>encode('trace-site',pkg,[-1]));
  assert.throws(()=>encode('trace-site',pkg,[2**32]));
  assert.throws(()=>encode('named',pkg,[{}]));
});
