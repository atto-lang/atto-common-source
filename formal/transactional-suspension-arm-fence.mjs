// SOURCE_FREE_MODEL_ONLY: serial scheduler actions for one reusable wake slot.
// Two generations and two ticket serials. Arm publication may happen inline,
// but dispatch is legal only after arm commit; failed arm revokes queued wake.
// No parallel memory-model, scheduler fairness, callback termination or guest proof.
function armFence(mut="none"){
 const initial={generation:1,serial:0,phase:"idle",ready:0};
 const key=s=>JSON.stringify(s),states=[initial],seen=new Set([key(initial)]);
 const ops=["issue","publish_ok","publish_error","arm_commit","arm_fault","claim","finish","advance"];
 const actions=ops.flatMap(op=>[1,2].flatMap(g=>[1,2].map(serial=>({op,g,serial}))));
 let accepted=0,denied=0,inline=0,revoked=0,claims=0,advances=0;
 const invariant=s=>{if(!["arm","wait"].includes(s.phase)&&s.ready!==0)throw Error("retained revoked wake");if(s.phase==="idle"&&s.serial!==0)throw Error("idle identity");};
 function check(s,t,a){
  invariant(t);
  if(["publish_ok","publish_error","arm_commit","arm_fault","claim","finish"].includes(a.op)&&
     (a.g!==s.generation||a.serial!==s.serial))throw Error("stale identity accepted");
  if(a.op==="claim"&&(s.phase!=="wait"||!s.ready))throw Error("uncommitted or duplicate dispatch");
  if(a.op==="arm_fault"&&(t.phase!=="revoked"||t.ready))throw Error("wake not revoked");
  if(a.op.startsWith("publish")&&(s.ready||!["arm","wait"].includes(s.phase)))throw Error("duplicate publication");
 }
 for(let i=0;i<states.length;i++){
  const s=states[i];invariant(s);
  for(const a of actions){
   const t={...s};let ok=false;
   const same=(a.g===s.generation||mut==="ignore_generation")&&(a.serial===s.serial||mut==="ignore_serial");
   const terminal=["idle","done","revoked"].includes(s.phase);
   if(a.op==="issue"&&terminal&&s.serial<2&&a.g===s.generation&&a.serial===s.serial+1){t.serial++;t.phase="arm";t.ready=0;ok=true;}
   if(a.op.startsWith("publish")&&same&&["arm","wait"].includes(s.phase)&&(!s.ready||mut==="duplicate_publish")){t.ready=a.op==="publish_ok"?1:2;ok=true;if(s.phase==="arm")inline++;}
   if(a.op==="arm_commit"&&same&&s.phase==="arm"){t.phase="wait";ok=true;}
   if(a.op==="arm_fault"&&same&&s.phase==="arm"){t.phase="revoked";if(mut!=="keep_wake")t.ready=0;ok=true;if(s.ready)revoked++;}
   if(a.op==="claim"&&same&&s.ready&&(s.phase==="wait"||(mut==="claim_before_commit"&&s.phase==="arm"))){t.phase="running";t.ready=0;ok=true;claims++;}
   if(a.op==="finish"&&same&&s.phase==="running"){t.phase="done";ok=true;}
   if(a.op==="advance"&&terminal&&s.generation<2&&a.g===s.generation+1&&a.serial===1){t.generation++;t.serial=0;t.phase="idle";ok=true;advances++;}
   if(!ok){denied++;continue;}
   accepted++;check(s,t,a);const k=key(t);if(!seen.has(k)){seen.add(k);states.push(t);}
  }
 }
 return {states:seen.size,accepted,denied,inline,revoked,claims,advances};
}

function tests(){
 const baseline=armFence(),mutations={};
 for(const k of ["inline","revoked","claims","advances"])if(!baseline[k])throw Error("vacuous "+k);
 for(const m of ["ignore_generation","ignore_serial","duplicate_publish","keep_wake","claim_before_commit"]){try{armFence(m)}catch(e){mutations[m]=e.message;continue;}throw Error("undetected "+m)}
 return {baseline,mutations};
}
console.log(JSON.stringify(tests()));
