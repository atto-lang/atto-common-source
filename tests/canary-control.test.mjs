// Host reference for stdlib/core/canary_control.atto and its vectors. The
// decision here is written as a rule table, not copied from the module.
// Regenerate the vectors with: node tests/canary-control.test.mjs --write
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import test from 'node:test';

const FILE = new URL('../contracts/v1/hot-deploy/canary-vectors-v1.txt', import.meta.url);
const HELD = new URL('../contracts/v1/hot-deploy/canary-held-vectors-v1.txt', import.meta.url);
const HOLD = 0, ADVANCE = 1, ROLLBACK = 2;

export function decide([members, failures, maxFailures, samples, minSamples, elapsed, maxElapsed]) {
  const rules = [
    [[members, failures, maxFailures, samples, elapsed].some(v => v < 0), ROLLBACK],
    [minSamples < 1 || maxElapsed < 1, ROLLBACK],
    [failures > maxFailures, ROLLBACK],
    [members === 0, ADVANCE],
    [samples >= minSamples, ADVANCE],
    [elapsed >= maxElapsed, ROLLBACK],
  ];
  return rules.find(([hit]) => hit)?.[1] ?? HOLD;
}

function* inputs() {
  for (const m of [-1, 0, 1, 7]) for (const f of [-1, 0, 1, 2]) for (const mf of [-1, 0, 1])
    for (const s of [-1, 0, 2, 3]) for (const ms of [0, 1, 3]) for (const e of [-1, 0, 4, 5]) for (const me of [0, 5])
      yield [m, f, mf, s, ms, e, me];
}

function render() {
  const head = [
    '# Atto canary decision vectors v1 (stdlib/core/canary_control.atto canary_decide).',
    '# Columns: members failures max_failures samples min_samples elapsed max_elapsed action',
    '# action: 0 HOLD, 1 ADVANCE, 2 ROLLBACK. Every Atto backend must match exactly.'];
  return [...head, ...[...inputs()].map(v => [...v, decide(v)].join(' '))].join('\n') + '\n';
}

// Columns: action released elapsed max_elapsed. Invalid evidence and limits
// are already a ROLLBACK in the action.
export function decideHeld([action, released, elapsed, maxElapsed]) {
  const rules = [
    [action === ROLLBACK, ROLLBACK],
    [action === HOLD, HOLD],
    [released === 1, ADVANCE],
    [elapsed < maxElapsed, HOLD],
  ];
  return rules.find(([hit]) => hit)?.[1] ?? ROLLBACK;
}

function* heldInputs() {
  for (const a of [HOLD, ADVANCE, ROLLBACK]) for (const r of [0, 1]) for (const e of [0, 4, 5, 6]) for (const me of [1, 5])
    yield [a, r, e, me];
}

function renderHeld() {
  const head = [
    '# Atto held canary vectors v1 (stdlib/core/canary_control.atto canary_held_decide).',
    '# Columns: action released elapsed max_elapsed result',
    '# action and result: 0 HOLD, 1 ADVANCE, 2 ROLLBACK. released: 0 or 1.'];
  return [...head, ...[...heldInputs()].map(v => [...v, decideHeld(v)].join(' '))].join('\n') + '\n';
}

if (process.argv.includes('--write')) {
  writeFileSync(FILE, render());
  writeFileSync(HELD, renderHeld());
}

test('vectors are the full product and match the rule table', () => {
  assert.equal(readFileSync(FILE, 'utf8'), render());
});

test('every action occurs and the ordering rules hold', () => {
  assert.deepEqual(new Set([...inputs()].map(decide)), new Set([HOLD, ADVANCE, ROLLBACK]));
  assert.equal(decide([7, 1, 0, 99, 1, 0, 5]), ROLLBACK); // failure beats success
  assert.equal(decide([7, 0, 0, 3, 3, 5, 5]), ADVANCE);   // evidence beats the deadline
  assert.equal(decide([7, 0, 0, 0, 1, 5, 5]), ROLLBACK);  // silence is not health
  assert.equal(decide([0, 0, 0, 0, 1, 0, 5]), ADVANCE);   // empty step exposes nobody
  assert.equal(decide([0, 1, 0, 0, 1, 0, 5]), ROLLBACK);  // but an earlier failure still counts
});

test('a held canary moves only when it is released', () => {
  assert.equal(readFileSync(HELD, 'utf8'), renderHeld());
  assert.equal(decideHeld([ADVANCE, 0, 4, 5]), HOLD);     // passed, waits for the others
  assert.equal(decideHeld([ADVANCE, 0, 5, 5]), ROLLBACK); // the controller is gone
  assert.equal(decideHeld([ADVANCE, 1, 5, 5]), ADVANCE);  // released first, so the deadline has lost
  assert.equal(decideHeld([ROLLBACK, 1, 0, 5]), ROLLBACK); // a failure still beats the release
  assert.equal(decideHeld([HOLD, 1, 0, 5]), HOLD);        // a release is no evidence
});
