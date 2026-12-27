import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInterval, permission, obligation, isConsuming, isExactlyOnce, checkCounts,
  analyzeProgram, checkCaptures, checkEscape, CallableInstance, milestone, exploreInterleavings,
  validateFfiContract, checkPreservation, loweringPlan,
} from '../tools/callable-contract-v1.mjs';

test('intervals: permission and obligation are independent', () => {
  assert.deepEqual(parseInterval('optional'), { min: 0, max: 1, spelling: 'optional' });
  assert.equal(isConsuming(parseInterval('optional')), true);
  assert.equal(isExactlyOnce(parseInterval('optional')), false, 'consuming != exactly-once');
  assert.equal(permission(parseInterval('between<2,4>')), 4);
  assert.equal(obligation(parseInterval('between<2,4>')), 2);
  assert.equal(isExactlyOnce(parseInterval('exactly<1>')), true);
  assert.throws(() => parseInterval('between<4,2>'), /min > max/);
  assert.throws(() => parseInterval('exactly<0>'), /N >= 1/);
  assert.throws(() => parseInterval('sometimes'), /unrecognised/);
});

test('counts: obligation only on successful exits; permission on all', () => {
  const once = parseInterval('once');
  assert.deepEqual(checkCounts(once, { starts: 0, completions: 0, successfulCompletions: 0, exitKind: 'exceptional' }), []);
  assert.deepEqual(checkCounts(once, { starts: 0, completions: 0, successfulCompletions: 0, exitKind: 'cancelled' }), []);
  assert.equal(checkCounts(once, { starts: 0, completions: 0, successfulCompletions: 0, exitKind: 'success' })[0].code, 'obligation-unmet-on-success');
  assert.equal(checkCounts(parseInterval('optional'), { starts: 2, completions: 2, successfulCompletions: 2, exitKind: 'success' })[0].code, 'permission-exceeded');
});

test('CFG: conditional optional call satisfies permission, loop widens to unbounded', () => {
  const prog = {
    entry: 'entry',
    blocks: {
      entry: { succ: ['then', 'else'], calls: [] },
      then: { succ: ['join'], calls: [{ instance: 'cb', effect: 'start' }, { instance: 'cb', effect: 'success' }] },
      else: { succ: ['join'], calls: [] },
      join: { succ: [], calls: [], exit: 'success' },
    },
  };
  const r = analyzeProgram(prog, { cb: 'optional' });
  assert.deepEqual(r.violations, []);
  assert.deepEqual(r.results.cb.exits.join.starts, [0, 1]);
  // once on the same program: obligation unmet on the else path.
  const r2 = analyzeProgram(prog, { cb: 'once' });
  assert.equal(r2.violations[0].code, 'obligation-unmet-on-success');
  // Unbounded loop: hi widens to Infinity, permission for many holds, once fails.
  const loop = { entry: 'entry', blocks: {
    entry: { succ: ['body'], calls: [] },
    body: { succ: ['body', 'exit'], calls: [{ instance: 'cb', effect: 'start' }] },
    exit: { succ: [], calls: [], exit: 'success' },
  } };
  assert.equal(analyzeProgram(loop, { cb: 'many' }).violations.length, 0);
  assert.equal(analyzeProgram(loop, { cb: 'once' }).violations[0].code, 'permission-exceeded');
  // Unknown indirect target cannot prove exactly-once.
  const unk = { entry: 'e', blocks: { e: { succ: [], calls: [{ instance: 'cb', effect: 'start', target: 'unknown' }], exit: 'success' } } };
  assert.ok(analyzeProgram(unk, { cb: 'once' }).violations.some((v) => v.code === 'unknown-target-cannot-prove-exactly-once'));
});

test('captures and escape: borrow! cannot escape, take! exactly once', () => {
  assert.deepEqual(checkCaptures([{ name: 'x', mode: 'take!' }, { name: 'x', mode: 'take!' }]).map((v) => v.code), ['double-take']);
  assert.equal(checkCaptures([{ name: 'x', mode: 'borrow!', exclusive: true, overlapsExclusive: true }])[0].code, 'overlapping-exclusive-loans');
  assert.equal(checkEscape({ captures: [{ name: 'x', mode: 'borrow!', scope: 'f' }], sinks: [{ capture: 'x', sink: 'return' }] })[0].code, 'borrow-escapes-scope');
  assert.deepEqual(checkEscape({ captures: [{ name: 'x', mode: 'borrow!', scope: 'f' }], sinks: [{ capture: 'x', sink: 'local', scope: 'f' }] }), []);
  assert.deepEqual(checkEscape({ captures: [{ name: 'x', mode: 'take!', scope: 'f' }], sinks: [{ capture: 'x', sink: 'heap' }] }), []);
});

test('retirement: fence before drain, drop exactly once incl. zero-call, idempotent', () => {
  const zero = new CallableInstance({ id: 'z', interval: 'never' });
  zero.register(); zero.retire(); zero.retire();
  assert.equal(zero.drops, 1); assert.equal(zero.state, 'reclaimed');
  assert.equal(zero.admit().reason, 'admission-closed');
  const c = new CallableInstance({ id: 'c', interval: 'optional' });
  c.register(); const grant = c.admit(); assert.equal(grant.admitted, true);
  assert.equal(c.admit().reason, 'permission-exceeded', 'max=1 permission fires before serial check');
  const serial = new CallableInstance({ id: 'ser', interval: 'many' });
  serial.register(); assert.equal(serial.admit().admitted, true);
  assert.equal(serial.admit().reason, 'serial-active');
  c.retire(); assert.equal(c.state, 'closing'); assert.equal(c.drops, 0, 'no drop while lease active');
  c.complete(grant.lease, 'success'); assert.equal(c.drops, 1); assert.equal(c.state, 'reclaimed');
  assert.equal(c.lateCallback().dispatched, false);
  const self = new CallableInstance({ id: 's', interval: 'many' });
  assert.equal(self.retire({ fromInvocationOf: 's' }).reason, 'self-retirement-deadlock');
  const cancelled = new CallableInstance({ id: 'k', interval: 'once' });
  cancelled.cancel(); assert.equal(cancelled.cancelledBeforeStart, true);
  cancelled.retire(); assert.equal(cancelled.drops, 1, 'cancelled-before-start still drops captures');
});

test('interleavings: invariants hold in both guest scheduling modes', () => {
  for (const mode of ['single-threaded', 'multithreaded']) {
    const r = exploreInterleavings({ maxStarts: 3, mode });
    assert.ok(r.states > 1 && r.transitions > 0, mode);
  }
});

test('FFI: missing fields and unbounded borrow retention rejected', () => {
  assert.equal(validateFfiContract({ cardinality: 'many' }).length, 4);
  assert.equal(validateFfiContract({ retention: 'unbounded', ownership: 'borrow!', cardinality: 'many', affinity: 'actor', retirementAck: true })[0].code, 'ffi-borrow-unbounded-retention');
  assert.deepEqual(validateFfiContract({ retention: 'bounded', ownership: 'take!', cardinality: 'once', affinity: 'actor', retirementAck: true }), []);
});

test('optimization preservation and AOT lowering erasure', () => {
  const before = { blocks: { a: { calls: [{ instance: 'cb', effect: 'start' }], retire: 'cb' }, b: { calls: [], exit: 'success' } } };
  const dce = { blocks: { b: { calls: [], exit: 'success' } } };
  assert.equal(checkPreservation(before, dce, 'dce')[0].code, 'dce-removed-retirement');
  assert.deepEqual(checkPreservation(before, before, 'inline'), []);
  assert.deepEqual(loweringPlan({ interval: 'never', noescape: true, concurrency: 'serial', captures: [{ name: 'x' }] }), { strategy: 'closure-elimination', runtimeChecks: [], reason: 'never-invoked proven' });
  assert.deepEqual(loweringPlan({ interval: 'optional', noescape: true, concurrency: 'serial', captures: [{ name: 'x' }], staticallyProved: true }).runtimeChecks, []);
  assert.equal(loweringPlan({ interval: 'many', noescape: false, concurrency: 'concurrent', captures: [{ name: 'x' }] }).runtimeSync, 'lease-counter');
});

const start = { instance: 'cb', effect: 'start' };
const success = { instance: 'cb', effect: 'success' };
const publish = { effect: 'publish', event: 'committed' };
const check = (blocks, bound = 'optional') =>
  analyzeProgram({ entry: 'e', after: { cb: ['committed'] }, blocks }, { cb: bound }).violations.map(v => v.code);
const linear = (calls, bound) => check({ e: { calls, exit: 'success' } }, bound);

test('terminal block checks order before call, including successful exit obligations', () => {
  assert.deepEqual(linear([publish, start, success], 'once'), []);
  assert.deepEqual(linear([start, publish, success], 'once'), ['missing-prerequisite']);
  assert.deepEqual(linear([publish, start, success, start, success]), ['permission-exceeded']);
  assert.deepEqual(linear([publish, success], 'once'), ['completion-without-start']);
  assert.deepEqual(linear([{ ...start, target: 'unknown' }]), ['unproved-indirect-call']);
});
test('a late bypass path invalidates an already visited join even with identical counts', () => {
  const blocks = { e: { succ: ['a','b'] }, a: { calls: [publish], succ: ['j'] },
    b: { succ: ['c'] }, c: { succ: ['j'] }, j: { calls: [start,success], exit: 'success' } };
  assert.deepEqual(check(blocks), ['missing-prerequisite']);
  blocks.c.calls = [publish];
  assert.deepEqual(check(blocks), []);
});
test('a back edge cannot justify the first call or conceal repeat without exit', () => {
  assert.deepEqual(check({ e: { calls: [start,success,publish], succ: ['e'] } }).sort(),
    ['missing-prerequisite','permission-exceeded']);
});
test('two prerequisite writes before one mutation through any alias or late dispatch', () => {
  const a = milestone(), b = milestone(), wrong = milestone();
  const requires = [a.observer,b.observer];
  const cb = new CallableInstance({ id: 'cb', interval: 'once', requires });
  requires.length = 0;
  const alias = cb;
  let mutations = 0;
  function fire() {
    const grant = alias.lateCallback();
    if (!grant.dispatched) return;
    mutations++;
    assert.equal(cb.admit().admitted, false);
    cb.complete(grant.lease, 'success');
  }
  wrong.publish(); fire(); a.publish(); fire();
  assert.equal(cb.starts, 0);
  b.publish(); fire(); fire(); cb.retire(); fire();
  assert.equal(mutations, 1);
  assert.deepEqual(cb.checkObligationOnSuccess(), []);
  assert.throws(() => new CallableInstance({ interval: 'once', requires: [{}] }));
});
test('failed call consumes permission even when caught', () => {
  const cb = new CallableInstance({ id: 'c', interval:'once' });
  cb.complete(cb.admit().lease, 'exceptional');
  assert.equal(cb.admit().admitted, false);
  assert.equal(cb.checkObligationOnSuccess()[0].code, 'obligation-unmet-on-success');
});
test('retire before publication cannot resurrect a cancelled registration', () => {
  const a = milestone();
  const cb = new CallableInstance({ id:'c', interval:'optional', requires:[a.observer] });
  cb.cancel(); cb.retire(); a.publish();
  assert.equal(cb.lateCallback().dispatched, false);
  assert.equal(cb.drops, 1);
});
test('duplicate, foreign and malformed completions cannot drain a live sibling', () => {
  const make = () => new CallableInstance({ id:'same', interval:'many', concurrency:'concurrent' });
  const cb = make(), other = make();
  const a = cb.admit().lease, b = cb.admit().lease;
  cb.retire();
  assert.ok(cb.complete(b,'success').ok);
  for (const lease of [b, other.admit().lease, Symbol(), undefined])
    assert.equal(cb.complete(lease,'success').ok, false);
  assert.equal(cb.complete(a,'bad').ok, false);
  assert.deepEqual([cb.active,cb.drops,cb.successes],[1,0,1]);
  assert.ok(cb.complete(a,'cancelled').ok);
  assert.deepEqual([cb.active,cb.drops,cb.successes],[0,1,1]);
});
test('bounds do not silently round or overflow to infinity', () => {
  assert.throws(() => parseInterval('exactly<9007199254740993>'));
  assert.throws(() => parseInterval('constructor'));
});
