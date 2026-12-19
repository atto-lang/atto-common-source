// Source-free bounded model; not a compiler, actual runtime, or weak-memory proof.
import assert from 'node:assert/strict';
import test from 'node:test';

const roles = ['read', 'read', 'write', 'write'];
const initial = [0, 0, 0, 0]; // idle, requested, acquired, released
const verbs = ['request', 'acquire', 'release'];
function safe(s) {
  const readers = s.filter((p, i) => p === 2 && roles[i] === 'read').length;
  const writers = s.filter((p, i) => p === 2 && roles[i] === 'write').length;
  return writers <= 1 && (writers === 0 || readers === 0);
}
function successors(s, mutant = '') {
  const active = s.map((p, i) => p === 2 ? roles[i] : '').filter(Boolean);
  return s.flatMap((p, i) => {
    if (p === 3) return [];
    if (p === 1) {
      const blocked = roles[i] === 'read'
        ? active.includes('write') && mutant !== 'read_during_write'
        : active.some(r => !(r === 'read' && mutant === 'write_during_read') &&
            !(r === 'write' && mutant === 'two_writers'));
      if (blocked) return [];
    }
    const next = [...s]; next[i]++;
    return [{next, event: {actor: i, role: roles[i], kind: verbs[p]}}];
  });
}
// The abstract linearization order is supplied, not inferred from wall clocks.
// A gap, partial snapshot, malformed sequence or unsafe history is never PASS.
function check(events, dropped = 0) {
  if (!Array.isArray(events) || !Number.isSafeInteger(dropped) || dropped < 0)
    return 'INVALID';
  if (dropped !== 0) return 'INCOMPLETE';
  const s = [...initial];
  for (const [i, e] of events.entries()) {
    if (!e || e.seq !== i || !Number.isInteger(e.actor) || e.actor < 0 ||
        e.actor >= roles.length || e.role !== roles[e.actor] ||
        e.kind !== verbs[s[e.actor]] || s[e.actor] === 3) return 'INVALID';
    s[e.actor]++;
    if (!safe(s)) return 'VIOLATION';
  }
  return s.every(p => p === 3) ? 'PASS' : 'INCOMPLETE';
}
function explore(mutant = '') {
  const pending = [{s: initial, history: []}];
  const seen = new Set(); let edges = 0, terminal = 0, concurrentRead = false;
  while (pending.length) {
    const {s, history} = pending.shift();
    const key = s.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    if (!safe(s)) return {counterexample: history, states: seen.size, edges};
    if (s[0] === 2 && s[1] === 2) concurrentRead = true;
    const next = successors(s, mutant);
    if (!next.length) {
      assert(s.every(p => p === 3), 'unexpected deadlock in finite model');
      assert.equal(check(history), 'PASS'); terminal++;
    }
    for (const t of next) {
      edges++;
      pending.push({s: t.next, history: [...history, {...t.event, seq: history.length}]});
    }
  }
  return {states: seen.size, edges, terminal, concurrentRead};
}

test('exhaustive finite critical reader/writer transition graph', () => {
  const r = explore();
  assert.equal(r.counterexample, undefined);
  assert.equal(r.terminal, 1);
  assert.equal(r.concurrentRead, true);
  assert(r.states > 100 && r.edges > r.states);
  console.log('MODEL', JSON.stringify(r));
});
for (const mutant of ['read_during_write', 'write_during_read', 'two_writers']) {
  test('detect unsafe admission mutant: ' + mutant, () => {
    const r = explore(mutant);
    assert(r.counterexample);
    assert.equal(check(r.counterexample), 'VIOLATION');
  });
}
test('complete trace, loss, gap, duplicate release, role mismatch and partial history', () => {
  const events = roles.flatMap((role, actor) => verbs.map(kind => ({role, actor, kind})))
    .map((e, seq) => ({...e, seq}));
  assert.equal(check(events), 'PASS');
  assert.equal(check(events, 1), 'INCOMPLETE');
  assert.equal(check(events.slice(0, -1)), 'INCOMPLETE');
  assert.equal(check(events.filter((_, i) => i !== 1)), 'INVALID');
  assert.equal(check([...events, {...events.at(-1), seq: events.length}]), 'INVALID');
  assert.equal(check([{...events[0], role: 'write'}, ...events.slice(1)]), 'INVALID');
  assert.equal(check(events, -1), 'INVALID');
  assert.equal(check(events, NaN), 'INVALID');
});
