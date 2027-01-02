// Host reference for stdlib/core/deploy_receipt.atto and its vectors, plus a
// bounded search showing that the rules never run one ID twice.
// Regenerate the vectors with: node tests/deploy-receipt.test.mjs --write
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import test from 'node:test';

const FILE = new URL('../contracts/v1/hot-deploy/receipt-vectors-v1.txt', import.meta.url);
const RUN = 0, REPLAY = 1, CONFLICT = 2, EXPIRED = 3, UNKNOWN = 4, INVALID = 5;
const MAX = 2n ** 63n - 1n;

export function admit([sameNamespace, sequence, issued, high, retained, sameRequest]) {
  const rules = [
    [!sameNamespace, UNKNOWN],
    [sequence < 1 || sequence > issued, INVALID],
    [retained && sameRequest, REPLAY],
    [retained, CONFLICT],
    [sequence <= high, EXPIRED],
  ];
  return rules.find(([hit]) => hit)?.[1] ?? RUN;
}
const issue = issued => issued < 0n || issued === MAX ? 0n : issued + 1n;
const slot = (sequence, capacity) => sequence < 1n || capacity < 1n ? -1n : sequence % capacity;

function* inputs() {
  for (const ns of [0, 1]) for (const seq of [-1, 0, 1, 2, 3, 4]) for (const issued of [0, 1, 3])
    for (const high of [0, 1, 2, 3]) for (const kept of [0, 1]) for (const same of [0, 1])
      yield [ns, seq, issued, high, kept, same];
}

function render() {
  const lines = [
    '# Atto deployment receipt vectors v1 (stdlib/core/deploy_receipt.atto).',
    '# admit same_namespace sequence issued high retained same_request result',
    '#   result: 0 RUN, 1 REPLAY, 2 CONFLICT, 3 EXPIRED, 4 UNKNOWN, 5 INVALID',
    '# issue issued next      (0 = exhausted)',
    '# slot sequence capacity slot      (-1 = bad input)',
    '# Every Atto backend must match exactly.'];
  for (const v of inputs()) lines.push(['admit', ...v, admit(v)].join(' '));
  for (const i of [-1n, 0n, 1n, 41n, MAX - 1n, MAX]) lines.push(`issue ${i} ${issue(i)}`);
  for (const s of [-1n, 0n, 1n, 31n, 32n, 33n, MAX]) for (const c of [-1n, 0n, 1n, 32n]) lines.push(`slot ${s} ${c} ${slot(s, c)}`);
  return lines.join('\n') + '\n';
}

if (process.argv.includes('--write')) writeFileSync(FILE, render());

test('vectors match the rule table and reach every result', () => {
  assert.equal(readFileSync(FILE, 'utf8'), render());
  assert.deepEqual(new Set([...inputs()].map(admit)), new Set([RUN, REPLAY, CONFLICT, EXPIRED, UNKNOWN, INVALID]));
});

// Every order of issuing and submitting 4 IDs with 2 different requests each,
// table of 1 or 2 slots, one instance restart. `ran` remembers everything and
// is only the oracle. `rule` can be replaced by a broken one.
function search(rule) {
  const seen = new Set(), stack = [];
  const push = s => { const k = JSON.stringify(s); if (!seen.has(k)) { seen.add(k); stack.push(s); } };
  for (const capacity of [1, 2]) push({capacity, ns: 1, issued: 0, high: 0, table: {}, ran: []});
  while (stack.length) {
    const s = stack.pop();
    if (s.issued < 4) push({...s, issued: s.issued + 1});
    if (s.ns === 1) push({...s, ns: 2, issued: 0, high: 0, table: {}});
    for (const ns of [1, 2]) for (let seq = 1; seq <= 4; ++seq) for (const request of ['a', 'b']) {
      const at = Number(slot(BigInt(seq), BigInt(s.capacity))), held = s.table[at];
      const kept = held?.seq === seq;
      const got = rule([ns === s.ns, seq, s.issued, s.high, kept, kept && held.request === request]);
      const before = s.ran.find(r => r.ns === ns && r.seq === seq);
      if (got === REPLAY && (!before || before.request !== request)) return 'replayed something that never ran';
      if (got !== RUN) continue;
      if (before) return 'ran twice';
      if (ns !== s.ns) return 'ran an ID from another instance';
      push({...s, high: Math.max(s.high, seq), table: {...s.table, [at]: {seq, request}}, ran: [...s.ran, {ns, seq, request}]});
    }
  }
  return null;
}

test('no ID runs twice, across eviction, reordering and restart', () => assert.equal(search(admit), null));

test('the search catches each broken rule', () => {
  const broken = {
    'no watermark': v => admit(v) === EXPIRED ? RUN : admit(v),
    'request ignored': v => admit(v) === CONFLICT ? REPLAY : admit(v),
    'instance ignored': ([, ...rest]) => admit([1, ...rest]),
    'lookup skipped': ([ns, seq, issued, high, , same]) => admit([ns, seq, issued, high < seq ? high : seq - 1, 0, same]),
  };
  for (const [name, rule] of Object.entries(broken)) assert.notEqual(search(rule), null, name);
});
