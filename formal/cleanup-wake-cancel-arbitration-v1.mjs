// SOURCE_FREE_MODEL_ONLY: linearized scheduler transitions, one context, bounded generations/epochs.
// Assumes trusted callback acknowledgement and a one-record non-suspending drain; not a concurrent implementation proof.
function verifyWakeCancel(){
 const init={gen:0,phase:"free",epoch:0,pin:false,queued:false,cancel:false,cause:"",cleanups:0};
 const operations=["admit","park","wake","ack","cancel","take","finish","drain","release"];
 const key=JSON.stringify;
 function step(s,op,g,e,mut=""){
  if(g!==s.gen&&mut!=="staleGeneration")return null;
  if(["wake","ack"].includes(op)&&e!==s.epoch&&mut!=="staleEpoch")return null;
  const n={...s};
  switch(op){
   case "admit":if(s.phase!=="free"||s.gen>=2)return null;return {...init,gen:s.gen+1,phase:"running"};
   case "park":if(s.phase!=="running"||s.pin||s.cancel||s.epoch>=2)return null;n.phase="parked";n.epoch++;n.pin=true;break;
   case "wake":if(s.phase!=="parked"||!s.pin||s.queued||s.cancel)return null;n.queued=true;break;
   case "ack":if(!s.pin)return null;n.pin=false;break;
   case "cancel":if(!["running","parked"].includes(s.phase)||s.cancel)return null;n.cancel=true;break;
   case "take":if(s.phase!=="parked"||(!s.queued&&!s.cancel))return null;n.queued=false;if(s.cancel&&mut!=="wakeWinsCancel"){n.phase="unwind";n.cause="cancel";}else n.phase="running";break;
   case "finish":if(s.phase!=="running")return null;n.phase="unwind";n.cause=s.cancel?"cancel":"normal";break;
   case "drain":if(s.phase!=="unwind")return null;n.cleanups++;n.phase="quiescent";break;
   case "release":if(s.phase!=="quiescent"||(s.pin&&mut!=="earlyRelease"))return null;return {...init,gen:s.gen};
   default:throw Error("op");
  }
  return n;
 }
 function bad(s,n,op,g,e){
  if(!n)return "";
  if(g!==s.gen)return "stale generation";
  if(["wake","ack"].includes(op)&&e!==s.epoch)return "stale wake epoch";
  if(s.cancel&&s.phase==="parked"&&op==="take"&&n.phase!=="unwind")return "cancelled continuation resumed";
  if(op==="release"&&(s.pin||s.phase!=="quiescent"||s.cleanups!==1))return "release before physical quiescence";
  if(n.cleanups>1)return "duplicate cleanup";
  if(n.phase==="free"&&(n.pin||n.queued||n.cleanups))return "dirty free";
  if(n.queued&&n.phase!=="parked")return "queued wake outside parked state";
  if(n.phase==="quiescent"&&n.cleanups!==1)return "missing cleanup";
  if(s.cancel&&["take","finish"].includes(op)&&n.cause!=="cancel")return "cancel lost";
  return "";
 }
 function explore(mut=""){
  const queue=[{s:init,trace:[]}],seen=new Set([key(init)]);let attempts=0,accepted=0,denied=0;
  for(let i=0;i<queue.length;i++){
   const {s,trace}=queue[i];
   for(const op of operations)for(let g=0;g<=2;g++)for(let e=0;e<=2;e++){
    attempts++;const n=step(s,op,g,e,mut);
    const why=bad(s,n,op,g,e);
    if(why)return {why,trace:[...trace,{op,g,e}]};
    if(!n){denied++;continue}accepted++;
    const k=key(n);if(!seen.has(k)){seen.add(k);queue.push({s:n,trace:[...trace,{op,g,e}]})}
   }
  }
  return {states:seen.size,attempts,accepted,denied};
 }
 const baseline=explore();if(baseline.why)throw Error(JSON.stringify(baseline));
 const mutations={};for(const m of ["staleGeneration","staleEpoch","wakeWinsCancel","earlyRelease"]){mutations[m]=explore(m);if(!mutations[m].why)throw Error("undetected "+m)}
 return {baseline,mutations};
}
console.log(JSON.stringify(verifyWakeCancel()));
