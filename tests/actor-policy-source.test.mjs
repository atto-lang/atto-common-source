// Source contract only: compiling and running the corpus belongs to each compiler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const policy=read('stdlib/actor/policy.atto'), edges=read('tests/fixtures/actor_policy_edges.atto');

test('the boundary corpus calls every exported policy function',()=>{
  const names=[...policy.matchAll(/^pub fnc (\w+)\(/gm)].map(m=>m[1]);
  assert.equal(names.length,15);
  for(const n of names)assert.match(edges,new RegExp('\\b'+n+'\\('),n);
});
test('every boundary case has its own exit code, distinct from success',()=>{
  const codes=[...edges.matchAll(/do return (\d+); fi$/gm)].map(m=>Number(m[1]));
  assert.deepEqual(codes,Array.from({length:137},(_,i)=>100+i));
  assert.ok(edges.endsWith('  return 42;\n}\n'));
});
test('the unit is freestanding: no namespace header and no imports',()=>{
  assert.doesNotMatch(policy,/^\s*(use|using|import)\b/m);
});
