// Host reference only. Each backend must also run these vectors on compiled
// stdlib/alloc/code_lease.atto before claiming guest execution parity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const vectors = JSON.parse(readFileSync(new URL('../contracts/v1/hot-deploy/lease-vectors-v1.json', import.meta.url), 'utf8'));
const LIMIT = 4294967295;
class Ledger {
  constructor(id) { this.id = Math.max(0, id); this.leases = 0; this.references = 0; this.retired = false; }
  increment(key) {
    if (!this.id || this.retired || this[key] >= LIMIT) return -1;
    return ++this[key];
  }
  decrement(key) { return this[key] <= 0 ? -1 : --this[key]; }
  acquire_lease() { return this.increment('leases'); }
  release_lease() { return this.decrement('leases'); }
  add_reference() { return this.increment('references'); }
  drop_reference() { return this.decrement('references'); }
  retire() {
    if (!this.id || this.retired) return 7;
    if (this.leases || this.references) return 4;
    this.retired = true;
    return 0;
  }
}
const operations = new Set(['acquire_lease', 'release_lease', 'add_reference', 'drop_reference', 'retire']);
assert.equal(vectors.schema, 'atto.hot-deploy.code-lease-v1');
assert.equal(new Set(vectors.cases.map(c => c.name)).size, vectors.cases.length);
for (const c of vectors.cases) {
  test(c.name, () => {
    const ledger = new Ledger(c.id);
    for (const [op, result, leases, refs, retired] of c.steps) {
      assert.ok(operations.has(op));
      assert.deepEqual([ledger[op](), ledger.leases, ledger.references, ledger.retired], [result, leases, refs, retired], op);
    }
  });
}
test('host counter-limit boundary (not a guest vector)', () => {
  const ledger = new Ledger(1);
  ledger.leases = LIMIT - 1;
  ledger.references = LIMIT - 1;
  assert.equal(ledger.acquire_lease(), LIMIT);
  assert.equal(ledger.add_reference(), LIMIT);
  assert.equal(ledger.acquire_lease(), -1);
  assert.equal(ledger.add_reference(), -1);
  assert.equal(ledger.leases, LIMIT);
  assert.equal(ledger.references, LIMIT);
});
