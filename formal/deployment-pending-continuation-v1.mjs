// MODEL_ONLY: finite extension of histories with pending invocations.
// A pending call may be omitted or completed successfully after the observation
// horizon. Rejected pending calls are observationally equivalent to omission
// for this reference (rejections do not change state). No runtime or liveness proof.
import {replay,validateEvent} from "./deployment-continuation-history-v1.mjs";
import {linearize} from "./deployment-continuation-linearizability-v1.mjs";
import {pathToFileURL} from "node:url";
import {readFileSync} from "node:fs";
export function linearizePending(prefix, operations, maxNodes=100000){
  if(!Array.isArray(prefix)||!Array.isArray(operations)||operations.length>10||!Number.isSafeInteger(maxNodes)||maxNodes<1||maxNodes>1000000)throw Error("history bounds");
  replay(prefix);
  const ids=new Set(),ticks=new Set(),completed=[],pending=[];
  let maxTick=0;
  for(const o of operations){
    if(!o||typeof o!=="object"||Array.isArray(o)||typeof o.id!=="string"||!o.id||ids.has(o.id)||!Number.isSafeInteger(o.call)||o.call<0||ticks.has(o.call))throw Error("invalid invocation");
    if(validateEvent(o.event))throw Error("invalid event");
    ids.add(o.id);ticks.add(o.call);maxTick=Math.max(maxTick,o.call);
    if(!Object.hasOwn(o,"return")){
      if(Object.hasOwn(o,"outcome"))throw Error("pending outcome");
      pending.push(o);continue;
    }
    if(!Number.isSafeInteger(o.return)||o.return<=o.call||ticks.has(o.return))throw Error("invalid response");
    if(Object.hasOwn(o,"outcome")&&!["accepted","rejected"].includes(o.outcome))throw Error("invalid outcome");
    ticks.add(o.return);maxTick=Math.max(maxTick,o.return);completed.push(o);
  }
  // Rank-compress timestamps to avoid overflow when completing pending calls.
  const rank=new Map([...ticks].sort((a,b)=>a-b).map((t,i)=>[t,i]));
  const done=completed.map(o=>({...o,call:rank.get(o.call),return:rank.get(o.return)}));
  let visited=0;
  for(let mask=0;mask<(1<<pending.length);mask++){
    if(visited===maxNodes)return {verdict:"unknown",order:null,completedPending:null,visited};
    const extension=pending.filter((_,i)=>mask&(1<<i)).map((o,i)=>({...o,call:rank.get(o.call),return:rank.size+i,outcome:"accepted"}));
    const r=linearize(prefix,[...done,...extension],maxNodes-visited);
    visited+=r.visited;
    if(r.verdict==="linearizable")return {verdict:r.verdict,order:r.order,completedPending:extension.map(o=>o.id),visited};
    if(r.verdict==="unknown")return {verdict:r.verdict,order:null,completedPending:null,visited};
  }
  return {verdict:"nonlinearizable",order:null,completedPending:null,visited};
}
export function selfTest(){
 const check=(x,m)=>{if(!x)throw Error(m)};
 const e=(op,extra={})=>({op,slot:"s",generation:1,...extra});
 const prefix=[{op:"publish",image:"g1"},e("begin",{image:"g1"}),e("park",{epoch:1}),e("register",{epoch:1,callback:"a"}),e("cancel"),e("finish")];
 const events=[e("ack",{epoch:1,callback:"a"}),e("release"),e("cleanup_failed")];
 let cases=0,legal=0,illegal=0;
 // Independently enumerate all optional pending subsets and all sequential orders;
 // completed operation outcomes are fixed, pending effects may be absent.
 function permute(a){return a.length===0?[[]]:a.flatMap((v,i)=>permute(a.filter((_,j)=>j!==i)).map(p=>[v,...p]));}
 for(let mask=0;mask<8;mask++){
   const ends=events.flatMap((_,i)=>mask&(1<<i)?[2*i]:[2*i,2*i+1]);
   for(const order of permute(ends)){
     if(events.some((_,i)=>!(mask&(1<<i))&&order.indexOf(2*i)>order.indexOf(2*i+1)))continue;
     for(let outcomes=0;outcomes<8;outcomes++){
       if(outcomes&mask)continue;
       const ops=events.map((event,i)=>({id:"o"+i,call:order.indexOf(2*i),event,...(mask&(1<<i)?{}:{return:order.indexOf(2*i+1),outcome:outcomes&(1<<i)?"accepted":"rejected"})}));
       function legalOrder(p){
         if(ops.some((o,i)=>Object.hasOwn(o,"return")&&!p.includes(i)))return false;
         for(const i of p)for(const j of p)if(Object.hasOwn(ops[i],"return")&&ops[i].return<ops[j].call&&p.indexOf(i)>p.indexOf(j))return false;
         let alive=true,owed=true,failed=false;
         for(const i of p){const ok=i===0?alive&&owed:i===1?alive&&!owed&&!failed:alive&&!failed;const must=ops[i].outcome!=="rejected";if(ok!==must)return false;if(ok){if(i===0)owed=false;else if(i===1)alive=false;else failed=true;}}
         return true;
       }
       const expected=Array.from({length:8},(_,m)=>[0,1,2].filter(i=>m&(1<<i))).some(subset=>permute(subset).some(legalOrder));
       const r=linearizePending(prefix,ops);
       check(r.verdict===(expected?"linearizable":"nonlinearizable"),"pending oracle mismatch");
       if(expected){check(legalOrder(r.order.map(id=>Number(id.slice(1)))),"invalid witness");legal++;}else illegal++;
       cases++;
     }
   }
 }
 const pending={id:"a",call:0,event:events[0]}, release={id:"r",call:1,return:2,event:events[1]};
 check(linearizePending(prefix,[pending,release],1).verdict==="unknown","budget");
 check(linearizePending(prefix,[{...pending,call:Number.MAX_SAFE_INTEGER-2},{...release,call:Number.MAX_SAFE_INTEGER-1,return:Number.MAX_SAFE_INTEGER}]).verdict==="linearizable","timestamp compression");
 let controls=0;for(const ops of [[{...pending,outcome:"accepted"}],[pending,{...release,id:"a"}],[pending,{...release,call:0}],[{...pending,event:{op:"bad"}}]]){let bad=false;try{linearizePending(prefix,ops)}catch{bad=true;}check(bad,"malformed pending history accepted");controls++;}
 return {cases,legal,illegal,controls:controls+2};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error("usage: node deployment-pending-continuation-v1.mjs --self-test|history.json");
 const input=process.argv[2]==="--self-test"?null:JSON.parse(readFileSync(process.argv[2],"utf8"));
 console.log(JSON.stringify(input===null?selfTest():linearizePending(input.prefix,input.operations,input.maxNodes)));
}
