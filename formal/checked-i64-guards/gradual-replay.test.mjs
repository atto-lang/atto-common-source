import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateGradualModel,validateGradualTranscript} from './replay.mjs';
const cases=[
 ['interval-model.smt2',6,3],
 ['gradual-extra.smt2',3,3],
 ['relational-order.smt2',7,5],
 ['loop-induction.smt2',6,4,2],
 ['modular-call.smt2',5,4,2],
];
for(const [name,proofs,mutants,reachable=0] of cases){
 const model=readFileSync(new URL('./'+name,import.meta.url));
 const labels=[...model.toString().matchAll(/\(echo "([^"\n]+)"\)/g)].map(m=>m[1]);
 const transcript=labels.flatMap(s=>[s,s.startsWith('P')?'unsat':'sat']).join('\n')+'\n';
 test(name+' exact bytes and transcript',()=>{
   validateGradualModel(name,model);
   assert.equal(labels.filter(s=>s.startsWith('P')).length,proofs);
   assert.equal(labels.filter(s=>s.startsWith('M')).length,mutants);
   assert.equal(labels.filter(s=>s.startsWith('R')).length,reachable);
   validateGradualTranscript(name,transcript);
 });
 test(name+' reject changed and swapped model bytes',()=>{
   for(const b of [Buffer.alloc(0),Buffer.concat([model,Buffer.from(' ')]),Buffer.from('(echo "unsat")\n')])
     assert.throws(()=>validateGradualModel(name,b),/unreviewed gradual/);
   const other=cases.find(([n])=>n!==name)[0];
   assert.throws(()=>validateGradualModel(name,readFileSync(new URL('./'+other,import.meta.url))),/unreviewed gradual/);
 });
 test(name+' reject incomplete, reordered and forged solver output',()=>{
   const lines=transcript.trimEnd().split('\n');
   const swapped=[...lines.slice(2,4),...lines.slice(0,2),...lines.slice(4)].join('\n')+'\n';
   for(const output of [transcript.slice(0,-4),transcript+'sat\n',swapped,
      transcript.replace('unsat','unknown'),transcript.replace('unsat','sat'),
      transcript.replace('\nsat\n','\nunsat\n'),'error\n'+transcript])
     assert.throws(()=>validateGradualTranscript(name,output),/incorrect gradual/);
 });
}
test('reject unregistered models',()=>{
 for(const name of ['../model.smt2','__proto__','constructor'])
   assert.throws(()=>validateGradualTranscript(name,''),/unknown gradual model/);
});
