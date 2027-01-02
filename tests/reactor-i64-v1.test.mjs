import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {lowerReactor} from '../src/reactor-i64-v1.mjs';

const file = new URL('../contracts/v1/actor-reactor/feedback.json', import.meta.url);
const sample = readFileSync(file, 'utf8');
const tag = 'reactor-i64-v1';
const unary = ['id', 1, [['arg', 0]]];
const sum = ['sum', 2, [['arg', 0], ['arg', 1], ['add']]];
const source = ['source', 'a', '10'];
function plan(fns, nodes, out) {
  return lowerReactor(JSON.stringify([tag, fns, nodes, out]));
}
function rejects(fn, code) {
  assert.throws(fn, err => err.code === code, code);
}

test('portable feedback example, immutable reads, rollback and equal-input feedback', () => {
  const ir = lowerReactor(sample);
  assert.deepEqual(ir.schedule, ['b','c','d','s']);
  assert.equal(ir.slots, 7);
  assert.equal(ir.work, 20);
  const g = ir.instantiate();
  const start = g.read();
  assert.equal(start.batch, null);
  assert.equal(start.values.s, 4n);
  const one = g.update('[["x","3"],["a","2"]]');
  assert.deepEqual(one.batch, [7n,14n]);
  assert.throws(() => { one.values.d = 1n; }, TypeError);
  assert.throws(() => { one.versions.d = 10n; }, TypeError);
  assert.throws(() => { one.batch[1] = 0n; }, TypeError);
  rejects(() => g.update('[["a","9223372036854775807"]]'), 'overflow');
  assert.equal(one, g.read());
  const two = g.update('[["a","2"]]');
  assert.deepEqual(two.batch, [7n,24n]);
  assert.equal(two.epoch, 2n);
  assert.equal(two.versions.d, 1n);
  assert.equal(two.versions.s, 2n);
  assert.equal(start.values.s, 4n);
  assert.equal(ir.instantiate().read().epoch, 0n);
});

test('closed calls reject forbidden operations transitively even in unused code', () => {
  for (const bad of ['send','spawn','clock','random','io','ffi','actor-state','suspend',
                     'capture','borrow-mut','escape','raise','panic','load','unbounded-loop']) {
    const fns = [['wrapper',1,[['arg',0],['call','unsafe_body']]], ['unsafe_body',1,[[bad]]]];
    assert.throws(() => plan(fns, [source], ['a']), /unapproved-operation wrapper -> unsafe_body/);
  }
  rejects(() => plan([['f',1,[['call','g']]]],[source],['a']), 'unknown-call');
  rejects(() => plan([['f',1,[['call','g']]],['g',1,[['call','f']]]],[source],['a']), 'recursion');
  rejects(() => plan([['f',1,[['arg',1]]]],[source],['a']), 'argument');
  rejects(() => plan([['f',1,[['add']]]],[source],['a']), 'stack');
  rejects(() => plan([['f',1,[['arg',0],['arg',0]]]],[source],['a']), 'stack');
  rejects(() => plan([['f',1,[['arg',0,'capture']]]],[source],['a']), 'shape');
});

test('work includes repeated transitive calls and rejects exponential expansion', () => {
  const fns = [unary];
  for (let i = 0; i < 16; i++) {
    const prev = fns.at(-1)[0];
    fns.push(['f'+i,1,[['arg',0],['call',prev],['call',prev]]]);
  }
  rejects(() => plan(fns,[source],['a']), 'work');
  const calls = [unary];
  for (let i=0; i<32; i++) calls.push(['f'+i,1,[['arg',0],['call',calls.at(-1)[0]]]]);
  rejects(() => plan(calls,[source],['a']), 'work');
});

test('malformed or unknown targets and values leave state untouched', () => {
  const g = lowerReactor(sample).instantiate();
  const old = g.read();
  for (const [pairs, code] of [
    [[], 'limit'], [[['a','1'],['a','2']], 'assignment'],
    [[['a','1'], ['s','0']], 'assignment'], [[['no','1']], 'assignment'],
    ...[true, 1, '01', '-0', '1.0', {}, ['1']].map(v => [[['a',v]], 'i64']),
    [[['a','-9223372036854775809']], 'overflow'],
  ]) {
    rejects(() => g.update(JSON.stringify(pairs)), code);
    assert.equal(g.read(), old);
  }
  rejects(() => g.update({toString(){ throw new Error('called a foreign function'); }}), 'encoding');
  assert.equal(g.read(), old);
});

test('reject unseeded, dangling, instantaneous, mixed and disconnected cycles', () => {
  const map = (id, dep) => ['map',id,'id',[dep]];
  rejects(() => plan([unary],[source,map('b',['delay','b'])],['a']), 'shape');
  rejects(() => plan([unary],[source,map('b',['delay','c','0'])],['a']), 'dependency');
  rejects(() => plan([unary],[source,map('b','b')],['a']), 'cycle');
  assert.throws(() => plan([unary,sum],[source,map('b','c'),
    ['combine','c','sum',['b',['delay','c','0']]]],['a']), /cycle b <- c <- b/);
  rejects(() => plan([unary],[source,map('a','a')],['a']), 'duplicate');
  rejects(() => plan([unary],[source,map('b','a')],['a','a']), 'duplicate-output');
  rejects(() => plan([unary],[source],['z']), 'output');
  rejects(() => plan([sum],[source,['map','b','sum',['a']]],['b']), 'arity');
});

test('repeated input and delayed value of same node retain distinct operand semantics', () => {
  const g = plan([sum], [source, ['combine','c','sum',['b',['delay','b','-1']]],
    ['combine','b','sum',['a','a']]], ['c','b']).instantiate();
  assert.equal(g.read().values.c, 19n);
  assert.deepEqual(g.update('[["a","3"]]').batch, [26n,6n]);
});

test('overflow is checked even if a later instruction would cancel it', () => {
  const g = plan([['f',1,[['arg',0],['lit','1'],['add'],['lit','1'],['sub']]]],
    [source,['map','b','f',['a']]],['b']).instantiate();
  rejects(() => g.update('[["a","9223372036854775807"]]'), 'overflow');
  assert.equal(g.read().epoch, 0n);
  assert.deepEqual(g.update('[["a","-9223372036854775808"]]').batch, [-(1n<<63n)]);
});

test('all 4096 histories of six scalar assignments sampled at every boundary', () => {
  const ir = plan([sum],[source,['combine','d','sum',['b','c']],
    ['combine','c','sum',['a','b']],['combine','b','sum',['a','a']]],['d']);
  for (let history=0; history<4096; history++) {
    const g = ir.instantiate();
    let prev = 10, version = 0n;
    for (let step=0; step<6; step++) {
      const x = (history >> (2*step)) & 3;
      if (prev !== x) version++;
      prev = x;
      const s = g.update(JSON.stringify([['a',String(x)]]));
      assert.equal(s.batch[0], BigInt(x*5));
      assert.equal(s.versions.d, version);
      assert.equal(s.epoch, BigInt(step+1));
    }
  }
});
