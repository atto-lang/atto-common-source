import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInterval, permission, obligation, isConsuming, isExactlyOnce, checkCounts,
  checkedLowering, analyzeProgram, checkCaptures, checkEscape, CallableInstance, milestone, exploreInterleavings,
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
  assert.deepEqual(loweringPlan({ interval: 'never', staticallyProved: true, noescape: true, suspends: false, concurrency: 'serial', captures: [{ name: 'x' }] }), { strategy: 'closure-elimination', runtimeChecks: [], preserveCaptureEffects: true });
  assert.deepEqual(loweringPlan({ interval: 'optional', noescape: true, suspends: false, concurrency: 'serial', captures: [{ name: 'x' }], staticallyProved: true }).runtimeChecks, []);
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

const call = (instance, effect) => ({instance, effect});
const local = { noescape: true, concurrency: 'serial', suspends: false };
const ordered = {
  entry: 'e', aliases: { a: 'cb', b: 'a' }, producers: { committed: 'commit' },
  after: {cb:['committed']},
  blocks: {
    e: { calls:[call('commit','start')], succ:['ok','caught'] },
    ok: { calls:[call('commit','success')], succ:['notify'] },
    caught: { calls:[call('commit','complete')], exit:'exceptional' },
    notify: { calls:[call('b','start'),call('a','success')], exit:'success' },
  },
};
const lower = (p, cb = local) => checkedLowering(p, {commit:'optional',cb:'once'}, {commit:local,cb});
test('normal completion authorizes aliases, a caught failure supplies a bypass witness', () => {
  assert.deepEqual(lower(ordered).plans.cb.runtimeChecks, []);
  const p = structuredClone(ordered);
  p.blocks.caught = {calls:[call('commit','complete')],succ:['notify']};
  const r = lower(p);
  assert.equal(r.plans,null);
  assert.deepEqual(r.violations[0].path,['e','caught','notify']);
  assert.equal(r.violations[0].event,'committed');
});
test('aliases share a budget and cannot create their own producer fact', () => {
  const p = structuredClone(ordered);
  p.blocks.notify.calls.push(start,success);
  assert.equal(lower(p).violations[0].code,'permission-exceeded');
  p.blocks.e.calls.push(publish);
  assert.throws(() => lower(p),/manual publication/);
  assert.throws(() => lower({...ordered, aliases:{a:'b',b:'a'}}),/cyclic/);
});
test('scheduling before callback is insufficient until observed success', () => {
  const p = structuredClone(ordered);
  p.blocks.ok.calls = [...p.blocks.notify.calls,call('commit','success')];
  p.blocks.notify.calls = [];
  assert.equal(lower(p).violations[0].code,'missing-prerequisite');
});
test('capture-free escaping, concurrent and suspended callbacks retain enforcement', () => {
  for (const variant of [{noescape:false},{concurrency:'concurrent'},{suspends:true}]) {
    const plan = lower(ordered,{...local,...variant,orderProved:true,staticallyProved:true}).plans.cb;
    assert.deepEqual(plan.runtimeChecks,['admission-guard','prerequisite-guard','retirement-fence','lease-count']);
  }
  assert.deepEqual(loweringPlan({...local, interval:'once'}).runtimeChecks,['admission-guard']);
  assert.ok(loweringPlan({...local, interval:'never'}).runtimeChecks.length);
});
test('optimizer rejects changed order, dependency, target, multiplicity or topology', () => {
  for (const mutate of [p=>p.blocks.notify.calls.reverse(), p=>p.after.cb.pop(),
    p=>p.producers.committed='cb',p=>p.aliases.a='commit',p=>p.blocks.notify.calls.push(start),
    p=>p.blocks.e.succ.pop()]) {
    const p = structuredClone(ordered);
    mutate(p);
    for (const pass of ['inline','dce','vectorize','unroll'])
      assert.ok(checkPreservation(ordered,p,pass).length);
  }
});
test('malformed exits and invalid count evidence cannot discharge a contract', () => {
  for (const block of [{},{exit:'ok'},{succ:['toString']},{succ:['e'],exit:'success'}])
    assert.throws(()=>analyzeProgram({entry:'e',blocks:{e:block}},{cb:'once'}));
  for (const n of [-1,NaN,Infinity,0.5,undefined])
    assert.equal(checkCounts(parseInterval('once'),{starts:n,completions:n,successfulCompletions:n,exitKind:'success'})[0].code,'invalid-count');
});
test('serial overlap and unfinished local calls block lowering even across joins', () => {
  const p = {entry:'e',blocks:{e:{succ:['a','b']},a:{calls:[start],succ:['j']},b:{succ:['j']},
    j:{calls:[start,success],exit:'cancelled'}}};
  const result = checkedLowering(p,{cb:'many'},{cb:local});
  assert.equal(result.plans,null);
  assert.deepEqual(result.violations.map(v=>v.code),['serial-overlap','live-at-scope-exit']);
  p.blocks.a.calls.push(success);
  assert.deepEqual(checkedLowering(p,{cb:'many'},{cb:local}).violations,[]);
});

test('retire through alias propagates across joins and loops, but permits drain', () => {
  const p = {entry:'e', aliases:{alias:'cb'}, blocks:{
    e:{succ:['a','b']}, a:{succ:['j']}, b:{retire:'alias',succ:['j']},
    j:{calls:[start,success],exit:'success'}}};
  const run = () => checkedLowering(p,{cb:'many'},{cb:local});
  assert.equal(run().violations[0].code,'admission-closed');
  p.blocks.b = {retire:'alias',exit:'cancelled'};
  assert.deepEqual(run().violations,[]);
  p.blocks.j = {calls:[start,success],retire:'alias',succ:['j']};
  assert.equal(run().violations[0].code,'admission-closed');
  p.blocks = { e:{calls:[start],retire:'alias',succ:['f']}, f:{calls:[success],exit:'success'} };
  assert.deepEqual(run().violations,[]);
  p.blocks.e.retire = 'absent';
  assert.throws(run,/retirement target/);
});
test('capture identity, escape boundaries and suspension are checked before lowering', () => {
  const loan = {name:'x',mode:'borrow!',scope:'inner'};
  const check = (overrides) => lower(ordered,{...local,captures:[loan],...overrides}).violations.map(v=>v.code);
  assert.ok(check({noescape:false}).includes('borrow-escapes-scope'));
  assert.ok(check({sinks:[{capture:'x',sink:'local',scope:'outer'}]}).includes('borrow-escapes-scope'));
  assert.ok(check({sinks:[{capture:'constructor',sink:'foreign'}]}).includes('unknown-capture'));
  assert.ok(check({captures:[loan,{name:'x',mode:'take!'}]}).includes('ambiguous-capture'));
  assert.ok(check({suspends:true}).includes('borrow-across-suspension'));
  assert.deepEqual(check({suspends:true,captures:[{...loan,pinned:true}]}),[]);
  assert.equal(lower(ordered,{...local,suspends:undefined}).plans.cb.strategy,'heap-closure');
});
test('pinning a loan cannot authorize overlapping exclusive use', () => {
  const p = {entry:'e',blocks:{e:{calls:[start,start,success,success],exit:'success'}}};
  const cb = {...local,concurrency:'concurrent',captures:[{name:'x',mode:'borrow!',exclusive:true,pinned:true}]};
  assert.equal(checkedLowering(p,{cb:'many'},{cb}).violations[0].code,'concurrent-exclusive-borrow');
});
test('serial admission requires quiescence even when reentrant, synchronous exploration differs', () => {
  const cb = new CallableInstance({id:'cb',interval:'many',reentrant:true});
  const first = cb.admit();
  assert.equal(cb.admit().reason,'serial-active');
  assert.ok(cb.complete(first.lease,'success').ok);
  assert.ok(cb.admit().admitted);
  assert.ok(exploreInterleavings({mode:'single-threaded'}).states < exploreInterleavings().states);
});

const stage = (operation, length, instance='cb') => ({instance, effect:'collection',operation,length});
const stages = (calls, bound) => checkedLowering({
  aliases:{alias:'cb'}, entry:'e', blocks:{e:{calls,exit:'success',exitSpan:{line:20}}}
}, {cb:bound}, {cb:local});
test('normal eager edges count attempts without allocating one IR node per element', () => {
  for (const op of ['map','filter','find']) {
    assert.deepEqual(stages([stage(op,0)],'never').violations,[]);
    assert.deepEqual(stages([stage(op,1)],'once').violations,[]);
    assert.equal(stages([stage(op,2)],'once').violations[0].code,'permission-exceeded');
    assert.deepEqual(stages([stage(op,3)],'between<1,3>').violations,[]);
  }
  assert.deepEqual(stages([stage('map',1000000000)],'exactly<1000000000>').violations,[]);
  assert.deepEqual(stages([stage('filter',3)],'exactly<3>').violations,[]);
  assert.equal(stages([stage('find',3)],'exactly<3>').violations[0].span.line,20);
  assert.equal(stages([stage('map',1,'alias'),start,success],'once').violations[0].index,1);
  for (const n of [undefined, -1, 1.5, Infinity, 2**53]) assert.throws(()=>stages([stage('map',n)],'many'));
  assert.throws(()=>stages([stage('flat_map',1)],'many'));
  assert.throws(()=>stages([{...start,count:8},success],'once'));
});
test('publication is conditional on nonempty input and diagnostics retain original alias and position', () => {
  const p = structuredClone(ordered);
  p.producers.second = 'commit';
  p.blocks = {e:{calls:[stage('filter',0,'commit'),call('a','start'),success],exit:'success'}};
  assert.equal(lower(p).violations[0].code,'missing-prerequisite');
  p.blocks.e.calls[0].length=1;
  assert.deepEqual(lower(p).violations,[]);
  p.blocks.e.calls.push({...call('b','start'),span:{line:9,column:3}},success);
  const v = lower(p).violations[0];
  assert.deepEqual([v.code,v.index,v.reference,v.span],['permission-exceeded',3,'b',{line:9,column:3}]);
});
