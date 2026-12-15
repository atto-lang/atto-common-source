import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {proposeClosureFrameCertificate as propose,verifyClosureFrameCertificate as verify} from '../reference/closure-frame-pair-certificate-v1.mjs';
import {planClosureFrame as plan} from '../reference/closure-frame-planner-v1.mjs';
const [exe,...extra]=process.argv.slice(2);assert.ok(exe&&!extra.length);
const cases=[],ops=['begin','use','drop','nop','suspend','exit'];
let rng=0x7a842519;
const pick=n=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng%n;};
const geo=n=>Array.from({length:n},()=>({size:String(1+pick(20)),align:String(2**pick(4))}));
function graph(events){return events.map((e,i)=>({...e,next:i+1===events.length?[]:[i+1]}));}
function add(cells,nodes,capacity='256',baseAlignment='8'){cases.push({cells,nodes,capacity,baseAlignment});}
for(let i=0;i<1536;i++){
 const n=1+pick(8),events=[];
 const live=new Set();
 for(let k=0;k<20;k++){
  const cell=pick(n);
  if(live.has(cell)){events.push({op:pick(2)?'use':'drop',cell});if(events.at(-1).op==='drop')live.delete(cell);}
  else{events.push({op:'begin',cell});live.add(cell);}
 }
 for(const cell of live)events.push({op:'drop',cell});
 events.push({op:'exit'});
 const g=geo(n);add(g,graph(events),String(1+pick(256)));
 // Corrupt an entry or terminal event while keeping graph shape.
 const bad=graph(events);bad[0]={op:'use',cell:0,next:[1]};add(g,bad);
}
for(let i=0;i<1024;i++){
 const n=1+pick(8),v=2+pick(7),nodes=Array.from({length:v},()=>{
  const op=ops[pick(6)],next=op==='exit'?[]:[...new Set(Array.from({length:1+pick(3)},()=>pick(v)))];
  return ['begin','use','drop'].includes(op)?{op,cell:pick(n),next}:{op,next};
 });
 add(geo(n),nodes);
}
// Branch join with mutually exclusive lifetimes; loop with a live cell only
// inside a cycle that drops it before the back-edge.
add([{size:'4',align:'4'},{size:'8',align:'8'}],[
 {op:'nop',next:[1,3]},{op:'begin',cell:0,next:[2]},{op:'drop',cell:0,next:[5]},
 {op:'begin',cell:1,next:[4]},{op:'drop',cell:1,next:[5]},{op:'nop',next:[0,6]},{op:'exit',next:[]}],'8');
const big=Array.from({length:32},()=>({size:'8',align:'8'}));
const events=[...big.map((_,cell)=>({op:'begin',cell})),...big.map((_,cell)=>({op:'use',cell})),...big.map((_,cell)=>({op:'drop',cell})),...Array.from({length:31},()=>({op:'nop'})),{op:'exit'}];
assert.equal(events.length,128);add(big,graph(events),'256');add(big,graph(events),'255');
const max='18446744073709551615';
add([{size:max,align:'1'},{size:'1',align:'1'}],graph([{op:'begin',cell:0},{op:'drop',cell:0},{op:'begin',cell:1},{op:'drop',cell:1},{op:'exit'}]),max,'9223372036854775808');
add([{size:max,align:'1'},{size:'1',align:'1'}],graph([{op:'begin',cell:0},{op:'begin',cell:1},{op:'drop',cell:0},{op:'drop',cell:1},{op:'exit'}]),max,'9223372036854775808');
let input=String(cases.length)+'\n',expected=[],valid=0,placed=0,invalid=0,refused=0;
for(const p of cases){
 const n=p.cells.length;
 input+=[n,p.nodes.length,p.capacity,p.baseAlignment].join(' ')+'\n';
 for(const g of p.cells)input+=g.size+' '+g.align+'\n';
 for(const node of p.nodes)input+=[ops.indexOf(node.op),node.cell??0,node.next.length,...node.next].join(' ')+'\n';
 const dummy={capacity:String(n),baseAlignment:'1',cells:p.cells.map((_,i)=>({offset:String(i),size:'1',align:'1'})),nodes:p.nodes};
 const cert=propose(dummy);
 if(!cert||!verify(dummy,cert)){assert.equal(plan(p),null);expected.push('INVALID');invalid++;continue;}
 valid++;
 const prefix='CERT '+cert.masks.map(m=>m.map(x=>x.toString(16)).join('')).join('');
 const result=plan(p);
 if(!result){refused++;expected.push(prefix+' REFUSED');continue;}
 assert.deepEqual(result.certificate,cert);placed++;
 expected.push(prefix+' OK '+result.used+' '+result.layout.cells.map(c=>c.offset).join(' '));
}
const run=spawnSync(resolve(exe),[],{input,encoding:'utf8',timeout:120000,maxBuffer:32*1024*1024});
assert.ifError(run.error);assert.equal(run.signal,null);assert.equal(run.status,0,run.stderr);assert.equal(run.stderr,'');
const actual=run.stdout.trimEnd().split('\n');assert.equal(actual.length,expected.length);
for(let i=0;i<actual.length;i++)assert.equal(actual[i],expected[i],'case '+i);
assert.equal(cases.length,4101);assert.ok(valid>1000&&placed>100&&invalid>1000&&refused>0);
console.log(JSON.stringify({cases:cases.length,valid,invalid,placed,refused,exactMasksAndOffsets:true}));
