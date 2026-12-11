import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {blob,emit,emitCanonical} from '../scripts/emit-code-lease-guest.mjs';
const source=readFileSync(new URL('../stdlib/alloc/code_lease.atto',import.meta.url));
const vectors=readFileSync(new URL('../contracts/v1/hot-deploy/lease-vectors-v1.json',import.meta.url));
test('exact canonical source and deterministic generated guest',()=>{
  const guest=emitCanonical();
  assert.ok(guest.startsWith(source.toString('utf8')));
  assert.equal(guest,emit(source,vectors));
  assert.equal(blob(Buffer.from(guest)),'1fc38c11fd6b686b83ef1459832d33a348e0387e');
});
test('all 42 vector operations are called once and checked in order',()=>{
  const guest=emitCanonical();
  const cases=JSON.parse(vectors).cases;
  const actual=[...guest.matchAll(/^  let actual_(\d+) = ledger_(\d+)\.(\w+)\(\);$/gm)].map(m=>[Number(m[1]),Number(m[2]),m[3]]);
  let n=0;
  assert.deepEqual(actual,cases.flatMap((c,i)=>c.steps.map(([op])=>[++n,i,op])));
  assert.equal(n,42);
  const exitCodes=[...guest.matchAll(/then return (\d+); fi$/gm)].map(m=>Number(m[1]));
  assert.deepEqual(exitCodes.filter(x=>x<=42),Array.from({length:42},(_,i)=>i+1));
  assert.deepEqual(exitCodes.filter(x=>x>=101),[101,102,103,104,105,106,107]);
  assert.ok(guest.endsWith('  stdio.println("ATTO_CODE_LEASE_V1=42");\n  return 0;\n}\n'));
});
test('changed library or golden vectors fail closed',()=>{
  assert.throws(()=>emit(Buffer.concat([source,Buffer.from('\n')]),vectors),/source changed/);
  assert.throws(()=>emit(source,Buffer.concat([vectors,Buffer.from('\n')])),/vectors changed/);
});
