// MODEL_ONLY: bounded completed successful operations, at most ten per history.
// Unique invocation/return ticks impose real-time order. A legal witness is a v1 replay.
// No pending operations, rejection outcomes, weak-memory semantics or trace authenticity proof.
// Budget exhaustion is UNKNOWN, never a passing or failing verdict.
import {replay} from "./deployment-continuation-history-v1.mjs";
import {pathToFileURL} from "node:url";
import {readFileSync} from "node:fs";
export function linearize(prefix, operations, maxNodes=100000){
  if(!Array.isArray(prefix)||!Array.isArray(operations)||operations.length>10||!Number.isSafeInteger(maxNodes)||maxNodes<1||maxNodes>1000000)throw Error("history bounds");
  replay(prefix);
  const ids=new Set(),ticks=new Set();
  for(const o of operations){
    if(!o||typeof o.id!=="string"||!o.id||ids.has(o.id)||!Number.isSafeInteger(o.call)||!Number.isSafeInteger(o.return)||o.call<0||o.call>=o.return||ticks.has(o.call)||ticks.has(o.return)||!o.event||typeof o.event!=="object")throw Error("invalid completed operation");
    ids.add(o.id);ticks.add(o.call);ticks.add(o.return);
  }
  const n=operations.length,full=(1<<n)-1;
  const predecessors=operations.map(o=>operations.reduce((m,p,j)=>p.return<o.call?m|(1<<j):m,0));
  let visited=0,exhausted=false;
  function dfs(mask,events,order){
    if(visited===maxNodes){exhausted=true;return null;}
    visited++;
    if(mask===full)return order;
    for(let i=0;i<n;i++){
      const bit=1<<i;
      if(mask&bit||(predecessors[i]&mask)!==predecessors[i])continue;
      const next=[...events,operations[i].event];
      try{replay(next)}catch(e){if(!(e instanceof Error)||!/^event \d+: /.test(e.message))throw e;continue;}
      const result=dfs(mask|bit,next,[...order,operations[i].id]);
      if(result||exhausted)return result;
    }
    return null;
  }
  const order=dfs(0,prefix,[]);
  return {verdict:order?"linearizable":exhausted?"unknown":"nonlinearizable",order,visited};
}
export function selfTest(){
 const check=(v,m)=>{if(!v)throw Error(m)};
 const e=(op,extra={})=>({op,slot:"s",generation:1,...extra});
 const prefix=[{op:"publish",image:"a"},e("begin",{image:"a"}),e("park",{epoch:1}),e("register",{epoch:1,callback:"a"}),e("register",{epoch:1,callback:"b"}),{op:"publish",image:"b"},{op:"retire",image:"a"},e("cancel"),e("finish")];
 const events=[e("ack",{epoch:1,callback:"a"}),e("ack",{epoch:1,callback:"b"}),e("release"),{op:"unload",image:"a"}];
 const ids=["a","b","release","unload"];
 // Enumerate every valid assignment of unique invocation/response endpoints.
 // Independent oracle: the required DAG a,b -> release -> unload plus real-time edges must be acyclic.
 const endpoints=Array.from({length:8},(_,i)=>i);
 let cases=0,legal=0,illegal=0;
 function enumerate(rest,order){
   if(rest.length){for(const x of rest){if(x%2===1&&!order.includes(x-1))continue;enumerate(rest.filter(y=>y!==x),[...order,x]);}return;}
   const ops=events.map((event,i)=>({id:ids[i],call:order.indexOf(2*i),return:order.indexOf(2*i+1),event}));
   const edges=Array.from({length:4},()=>Array(4).fill(false));
   edges[0][2]=edges[1][2]=edges[2][3]=true;
   for(let i=0;i<4;i++)for(let j=0;j<4;j++)if(ops[i].return<ops[j].call)edges[i][j]=true;
   for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)edges[i][j] ||= edges[i][k]&&edges[k][j];
   const expected=!edges.some((row,i)=>row[i]);
   const actual=linearize(prefix,ops);
   check(actual.verdict===(expected?"linearizable":"nonlinearizable"),"DAG oracle mismatch");
   if(expected){
     const rank=new Map(actual.order.map((id,i)=>[id,i]));
     for(let i=0;i<4;i++)for(let j=0;j<4;j++)if(edges[i][j])check(rank.get(ids[i])<rank.get(ids[j]),"invalid witness");
     check(replay([...prefix,...actual.order.map(id=>events[ids.indexOf(id)])]).pins===0,"witness debt");
     legal++;
   }else illegal++;
   cases++;
 }
 enumerate(endpoints,[]);
 const overlap=events.map((event,i)=>({id:ids[i],call:i,return:i+4,event}));
 check(linearize(prefix,overlap,1).verdict==="unknown","budget must not produce false denial");
 check(linearize(prefix,[]).verdict==="linearizable","empty history");
 const stale={id:"stale",call:0,return:1,event:e("ack",{epoch:2,callback:"a"})};
 check(linearize(prefix,[stale]).verdict==="nonlinearizable","stale acknowledgement");
 let malformed=false;try{linearize(prefix,[stale,{...stale,id:"other"}])}catch{malformed=true;}check(malformed,"ambiguous timestamps accepted");
 return {cases,legal,illegal,additional:4};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==3)throw Error("usage: node deployment-continuation-linearizability-v1.mjs --self-test|history.json");
  const input=process.argv[2]==="--self-test"?null:JSON.parse(readFileSync(process.argv[2],"utf8"));
  console.log(JSON.stringify(input===null?selfTest():linearize(input.prefix,input.operations,input.maxNodes)));
}
