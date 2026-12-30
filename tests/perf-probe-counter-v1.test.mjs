import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const vectors=read('../contracts/perf-probe-counter-v1.proposed.json');
const registry=read('../contracts/perf-probes-aot-v1.json');
function replay(c,ids,max){let enabled=c.initial_enabled;const counters=c.initial.map(([n,s])=>[BigInt(n),s]);return c.steps.map(({action})=>{let outcome="configured";if("enable" in action)enabled=action.enable;else if(!enabled)outcome="disabled";else{const key=BigInt(action.key),divisor=BigInt(action.divisor);if(key<0n||divisor<1n||divisor>65536n||key%divisor!==0n)outcome="unsampled";else{const i=ids.indexOf(action.id);if(i<0)outcome="unknown_probe";else{outcome="recorded";if(counters[i][0]===max)counters[i][1]=true;else counters[i][0]++}}}return {action,outcome,enabled,observations:counters.map(([n,s])=>[n.toString(),s])}})}
test('fixed registry counter boundary corpus (reference only)',()=>{
 assert.deepEqual(vectors.ids,registry.registry.map(x=>x.id));
 assert.equal(vectors.counter_max,'18446744073709551615');
 assert.equal(vectors.cases.length,28);
 let transitions=0;
 for(const c of vectors.cases){assert.deepEqual(replay(c,vectors.ids,BigInt(vectors.counter_max)),c.steps,c.name);transitions+=c.steps.length;}
 assert.equal(transitions,448);
});
