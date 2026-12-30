import assert from 'node:assert/strict';
import {planClosureFrame as plan} from '../reference/closure-frame-planner-v1.mjs';
import {verifyClosureFrameCertificate as verify} from '../reference/closure-frame-pair-certificate-v1.mjs';
const shapes=[{size:'1',align:'1'},{size:'2',align:'1'},{size:'2',align:'2'},{size:'3',align:'1'},{size:'4',align:'4'}];
function linear(intervals,cells,cap){
 const ops=[];
 for(let t=0;t<4;t++){
  for(let i=0;i<3;i++)if(intervals[i][1]===t)ops.push({op:'drop',cell:i});
  for(let i=0;i<3;i++)if(intervals[i][0]===t)ops.push({op:'begin',cell:i});
 }
 ops.push({op:'exit'});
 return {capacity:String(cap),baseAlignment:'4',cells,nodes:ops.map((n,i)=>({...n,next:i+1===ops.length?[]:[i+1]}))};
}
function concrete(p,r,intervals){
 if(!r)return;
 assert.ok(verify(r.layout,r.certificate));
 let high=0;
 for(let time=0;time<3;time++){
  const used=new Set();
  for(let i=0;i<3;i++){
   const c=r.layout.cells[i],o=Number(c.offset),s=Number(c.size);
   assert.equal(c.size,p.cells[i].size);assert.equal(c.align,p.cells[i].align);
   assert.equal(o%Number(c.align),0);assert.ok(o+s<=Number(p.capacity));high=Math.max(high,o+s);
   if(intervals[i][0]<=time&&time<intervals[i][1])for(let b=o;b<o+s;b++){assert.ok(!used.has(b));used.add(b);}
  }
 }
 assert.equal(r.used,String(high));
}
const intervals=[];for(let a=0;a<3;a++)for(let b=a+1;b<=3;b++)intervals.push([a,b]);
let cases=0,accepted=0,reused=0,refused=0;
for(const a of intervals)for(const b of intervals)for(const c of intervals)
 for(const x of shapes)for(const y of shapes)for(const z of shapes){
  const iv=[a,b,c],cells=[x,y,z],p=linear(iv,cells,16);
  const r=plan(p);assert.ok(r,'ample frame must fit');concrete(p,r,iv);
  assert.deepEqual(r,plan(p),'determinism');cases++;accepted++;
  if(Number(r.used)<cells.reduce((n,s)=>n+Number(s.size),0))reused++;
  const tight=linear(iv,cells,4),q=plan(tight);
  cases++;if(q){accepted++;concrete(tight,q,iv);}else refused++;
 }
const seq={capacity:'4',baseAlignment:'4',cells:[shapes[4],shapes[4]],
 nodes:[{op:'begin',cell:0,next:[1]},{op:'drop',cell:0,next:[2]},{op:'begin',cell:1,next:[3]},{op:'drop',cell:1,next:[4]},{op:'exit',next:[]}]};
const yes=plan(seq);assert.equal(yes.used,'4');assert.deepEqual(yes.layout.cells.map(c=>c.offset),['0','0']);
const simultaneous={...seq,nodes:[{op:'begin',cell:0,next:[1]},{op:'begin',cell:1,next:[2]},{op:'drop',cell:0,next:[3]},{op:'drop',cell:1,next:[4]},{op:'exit',next:[]}]};
assert.equal(plan(simultaneous),null);
const high={capacity:'18446744073709551615',baseAlignment:'9223372036854775808',cells:[{size:'18446744073709551615',align:'1'},{size:'1',align:'9223372036854775808'}],nodes:simultaneous.nodes};
assert.equal(plan(high),null);
for(const bad of [{...seq,capacity:'04'},{...seq,baseAlignment:'3'},{...seq,cells:Array(2)},{...seq,cells:[{size:'0',align:'1'}]},{...seq,nodes:[{op:'use',cell:0,next:[0]}]},{...seq,nodes:[{op:'begin',cell:0,next:[1]},{op:'suspend',next:[1]}]}])assert.equal(plan(bad),null);
assert.equal(cases,54000);assert.ok(reused>0&&refused>0);
console.log(JSON.stringify({cases,accepted,refused,reused,controls:9}));
