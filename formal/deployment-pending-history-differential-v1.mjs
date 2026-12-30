// MODEL_ONLY: independent search oracle for the canonical pending-history checker.
// Test-only adapter translates explicit null to the canonical absent return field.
// Pending operations have return:null and no observed outcome. A witness may
// complete an admitted pending operation or omit it, never omit a completed one.
// No liveness, production-trace completeness, weak-memory or unbounded proof.
import {replay,validateEvent} from "./deployment-continuation-history-v1.mjs";
import {linearizePending as canonicalPending} from "./deployment-pending-continuation-v1.mjs";
import {pathToFileURL} from "node:url";
function referencePending(prefix, operations, maxNodes=100000) {
  if(!Array.isArray(prefix)||!Array.isArray(operations)||operations.length>10||!Number.isSafeInteger(maxNodes)||maxNodes<1||maxNodes>1000000)throw Error("history bounds");
  replay(prefix);
  const ids=new Set(),ticks=new Set();
  let mandatory=0;
  for(let i=0;i<operations.length;i++){
    const o=operations[i];
    if(!o||typeof o!=="object"||Array.isArray(o)||typeof o.id!=="string"||!o.id||ids.has(o.id)||!Number.isSafeInteger(o.call)||o.call<0||ticks.has(o.call)||!Object.hasOwn(o,"return"))throw Error("invalid operation");
    ids.add(o.id);ticks.add(o.call);
    if(o.return===null){
      if(Object.hasOwn(o,"outcome"))throw Error("pending outcome must be unobserved");
    }else{
      if(!Number.isSafeInteger(o.return)||o.return<=o.call||ticks.has(o.return)||!["accepted","rejected"].includes(o.outcome))throw Error("invalid completed operation");
      ticks.add(o.return);mandatory|=1<<i;
    }
    const malformed=validateEvent(o.event);if(malformed)throw Error("invalid event: "+malformed);
  }
  const predecessors=operations.map(o=>operations.reduce((m,p,j)=>p.return!==null&&p.return<o.call?m|(1<<j):m,0));
  let visited=0,exhausted=false;
  function dfs(mask,events,order){
    if(visited>=maxNodes){exhausted=true;return null;}
    visited++;
    if((mask&mandatory)===mandatory)return {mask,order};
    for(let i=0;i<operations.length;i++){
      const bit=1<<i,o=operations[i];
      if(mask&bit||(predecessors[i]&mask)!==predecessors[i])continue;
      const next=[...events,o.event];
      let accepted=true;
      try{replay(next)}catch(e){if(!(e instanceof Error)||!e.message.startsWith("event "+events.length+": "))throw e;accepted=false;}
      if(o.return!==null&&accepted!==(o.outcome==="accepted"))continue;
      // A pending rejection leaves state unchanged and may always be omitted.
      if(o.return===null&&!accepted)continue;
      const result=dfs(mask|bit,accepted?next:events,[...order,{id:o.id,outcome:accepted?"accepted":"rejected"}]);
      if(result||exhausted)return result;
    }
    return null;
  }
  const witness=dfs(0,prefix,[]);
  return {verdict:witness?"linearizable":exhausted?"unknown":"nonlinearizable",order:witness?witness.order:null,dropped:witness?operations.filter((_,i)=>!(witness.mask&(1<<i))).map(o=>o.id):null,visited};
}
export function pendingSelfTest(){
  const check=(v,m)=>{if(!v)throw Error(m)};
  const e=(op,extra={})=>({op,slot:"s",generation:1,...extra});
  const prefix=[{op:"publish",image:"a"},e("begin",{image:"a"}),e("park",{epoch:1}),e("register",{epoch:1,callback:"a"}),{op:"publish",image:"b"},{op:"retire",image:"a"},e("cancel"),e("finish")];
  const events=[e("ack",{epoch:1,callback:"a"}),e("release"),{op:"unload",image:"a"}];
  const perms=xs=>xs.length===0?[[]]:xs.flatMap((x,i)=>perms(xs.filter((_,j)=>i!==j)).map(p=>[x,...p]));
  let cases=0,legal=0,illegal=0,extended=0;
  // Independent oracle: enumerate subsets and permutations, with a boolean debt machine.
  for(const pendingMask of [1,2,3,4,5,6,7,0]){
    const endpoints=[0,2,4,...[0,1,2].filter(i=>!(pendingMask&(1<<i))).map(i=>2*i+1)];
    for(const schedule of perms(endpoints)){
      if([0,1,2].some(i=>!(pendingMask&(1<<i))&&schedule.indexOf(2*i)>schedule.indexOf(2*i+1)))continue;
      const completed=[0,1,2].filter(i=>!(pendingMask&(1<<i)));
      for(let outcomes=0;outcomes<(1<<completed.length);outcomes++){
        const ops=events.map((event,i)=>({id:String(i),call:schedule.indexOf(2*i),return:pendingMask&(1<<i)?null:schedule.indexOf(2*i+1),event,...(pendingMask&(1<<i)?{}:{outcome:outcomes&(1<<completed.indexOf(i))?"accepted":"rejected"})}));
        const valid=p=>{
          if(completed.some(i=>!p.includes(i)))return false;
          if(p.some(i=>p.some(j=>ops[i].return!==null&&ops[i].return<ops[j].call&&p.indexOf(i)>p.indexOf(j))))return false;
          let owed=true,alive=true,loaded=true;
          for(const i of p){
            const ok=i===0?alive&&owed:i===1?alive&&!owed:loaded&&!alive;
            if(ops[i].return!==null&&ok!==(ops[i].outcome==="accepted"))return false;
            if(ok){if(i===0)owed=false;else if(i===1)alive=false;else loaded=false;}
          }
          return true;
        };
        let expected=false;
        for(let subset=0;subset<8;subset++){
          if((subset&(~pendingMask&7))!==(~pendingMask&7))continue;
          if(perms([0,1,2].filter(i=>subset&(1<<i))).some(valid)){expected=true;break;}
        }
        const actual=referencePending(prefix,ops);
        check(actual.verdict===(expected?"linearizable":"nonlinearizable"),"pending oracle mismatch");
        const canonicalOps=ops.map(o=>{if(o.return!==null)return o;const {return:unused,...pending}=o;return pending;});
        const canonical=canonicalPending(prefix,canonicalOps);
        check(canonical.verdict===actual.verdict,"canonical pending checker disagreement");
        if(expected){
          const order=canonical.order.map(Number);
          check(valid(order),"invalid canonical witness");
          check(canonical.completedPending.every(id=>ops[Number(id)].return===null&&order.includes(Number(id))),"invalid canonical completion inventory");
          check(order.filter(i=>ops[i].return===null).length===canonical.completedPending.length,"missing canonical completion");
        }
        if(expected){
          const order=actual.order.map(x=>Number(x.id));
          check(valid(order),"invalid pending witness");
          check(actual.dropped.every(id=>ops[Number(id)].return===null),"dropped completed");
          let observed=[...prefix];
          for(const x of actual.order){
            const event=events[Number(x.id)];
            let ok=true;try{replay([...observed,event])}catch{ok=false;}
            check(ok===(x.outcome==="accepted"),"witness outcome");
            if(ok)observed.push(event);
          }
          if(order.some(i=>ops[i].return===null))extended++;
          legal++;
        }else illegal++;
        cases++;
      }
    }
  }
  const ack={id:"ack",call:0,return:null,event:events[0]};
  const release={id:"release",call:1,return:2,event:events[1],outcome:"accepted"};
  check(referencePending(prefix,[ack,release],1).verdict==="unknown","budget must remain unknown");
  check(referencePending(prefix,[ack]).dropped[0]==="ack","pending-only may be omitted");
  check(referencePending(prefix,[{...ack,call:3},release]).verdict==="nonlinearizable","later pending cannot repair completed release");
  check(referencePending(prefix,[ack,release]).order[0].id==="ack","pending acknowledgement necessary");
  let malformed=0;
  for(const ops of [[{...ack,outcome:"accepted"}],[{...ack,event:{op:"nope"}}],[ack,{...ack,id:"other"}],[{...release,return:0}],[{...release,outcome:"maybe"}],[ack,{...release,call:0}]]){
    let threw=false;try{referencePending(prefix,ops)}catch{threw=true;}check(threw,"malformed history accepted");malformed++;
  }
  return {cases,legal,illegal,extended,controls:malformed+4};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==3)throw Error("usage: node deployment-pending-history-differential-v1.mjs --self-test");
  if(process.argv[2]!=="--self-test")throw Error("test-only oracle");
  console.log(JSON.stringify(pendingSelfTest()));
}
