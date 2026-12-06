// Host reference only: this is not an Atto compiler or guest interpreter.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
function planner(desired,ready,starting,stopping,capacity,mutant="none"){
  if(desired<0n||ready<0n||starting<0n||stopping<0n||capacity<0n)return -2;
  if(desired>capacity||ready>capacity)return -2;
  if(starting>capacity-ready)return -2;
  if(stopping>capacity-ready-starting)return -2;
  const live=mutant==="ready_only"?ready:ready+starting;
  if(live>desired)return -1;
  if(live<desired){
    if((mutant==="early_release"?0n:stopping)<capacity-ready-starting)return 1;
    return 2;
  }
  if(mutant!=="fixed_while_pending"&&(starting>0n||stopping>0n))return 2;
  return 0;
}
function oracle(d,r,s,t,c){
  const occupied=r+s+t,live=r+s;
  if([d,r,s,t,c].some(n=>n<0n)||d>c||occupied>c)return -2;
  if(live> d)return -1;
  if(live<d)return occupied===c?2:1;
  return s+t===0n?0:2;
}
function verify(){
  const domains=[[-1n,0n,1n,2n,3n,4n],[-9223372036854775808n,-1n,0n,1n,2n,9223372036854775806n,9223372036854775807n]];
  let cases=0,counts={"-2":0,"-1":0,"0":0,"1":0,"2":0};
  const mutants={ready_only:0,early_release:0,fixed_while_pending:0};
  const assert=(x,m)=>{if(!x)throw Error(m)};
  for(const vals of domains)for(const d of vals)for(const r of vals)for(const s of vals)for(const t of vals)for(const c of vals){
    const result=planner(d,r,s,t,c),expected=oracle(d,r,s,t,c);
    assert(result===expected,"oracle mismatch");cases++;counts[result]++;
    if(result===1)assert(r+s+t<c&&r+s<d,"spawn beyond capacity or desired");
    if(result===-1)assert(r+s>d&&r+s>0n,"stop without surplus");
    if(result===0)assert(r===d&&s===0n&&t===0n,"false fixed point");
    for(const m of Object.keys(mutants))if(planner(d,r,s,t,c,m)!==expected)mutants[m]++;
  }
  for(const n of Object.values(counts))assert(n>0,"vacuous action");
  for(const n of Object.values(mutants))assert(n>0,"surviving mutant");
  return {cases,counts,mutants};
}
const source=readFileSync(new URL('../stdlib/std/reconcile_policy.atto',import.meta.url)),fixture=readFileSync(new URL('../fixtures/reconcile-policy-v1/smoke.atto',import.meta.url));
const blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
assert.equal(blob(source),'6305ffb1b34305878b7b6380b996978ed0a4ddfe');assert.equal(blob(fixture),'bc4eee426239a579468023066c6d5cf3690f577a');
assert.deepEqual(fixture.subarray(0,source.length),source);
console.log(JSON.stringify(verify()));
