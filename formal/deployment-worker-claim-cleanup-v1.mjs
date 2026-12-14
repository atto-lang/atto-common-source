// MODEL_ONLY: one reusable frame slot, two workers, two callback identities,
// two generations and two wake epochs. Atomic serialized steps, no weak-memory proof.
// Proposed conservative cleanup policy: failed cleanup retains image pin in quarantine.
// Physical completion and cleanup outcome are trusted observations, not implementation proof.
// Does not claim liveness for failures, recovery, or general concurrent linearizability.
function explore(mode="baseline"){
 const init={phase:"free",gen:0,epoch:0,owner:-1,cancel:false,registered:0,pending:0,cleanup:"none",pin:false};
 const ops=[["admit",-1,-1,-1],...Array.from({length:2},(_,w)=>["claim",w,-1,-1])];
 for(let g=1;g<=2;g++){
  for(let w=0;w<2;w++)for(const op of ["claim","park","finish"])ops.push([op,w,g,0]);
  for(const op of ["cancel","cleanup_begin","cleanup_ok","cleanup_fail","release","finish_idle"])ops.push([op,-1,g,0]);
  for(let e=1;e<=2;e++)for(let b=0;b<2;b++)for(const op of ["register","wake","ack"])ops.push([op,b,g,e]);
 }
 function step(s,[op,a,g,e]){
  const t={...s};
  if(op!=="admit"&&(s.phase==="free"||(g!==s.gen&&mode!=="staleGeneration")))return null;
  const bit=1<<a;
  switch(op){
   case "admit":if(s.phase!=="free"||s.gen===2)return null;return {...init,phase:"ready",gen:s.gen+1,pin:true};
   case "claim":if((s.phase!=="ready"&&!(mode==="doubleClaim"&&s.phase==="running"))||s.cancel)return null;t.phase="running";t.owner=a;break;
   case "park":if(s.phase!=="running"||(s.owner!==a&&mode!=="foreignPark")||s.cancel||(s.pending&&mode!=="parkWithDebt")||s.epoch===2)return null;t.phase="parked";t.owner=-1;t.epoch++;t.registered=0;break;
   case "register":if(s.phase!=="parked"||s.cancel||e!==s.epoch||s.registered&bit)return null;t.registered|=bit;t.pending|=bit;break;
   case "wake":if(s.phase!=="parked"||(s.cancel&&mode!=="wakeCancelled")||(e!==s.epoch&&mode!=="staleEpoch")||!(s.pending&bit))return null;t.phase="ready";break;
   case "ack":if((e!==s.epoch&&mode!=="staleEpoch")||!(s.pending&bit))return null;t.pending&=~bit;break;
   case "cancel":if(s.cancel||s.phase==="finished")return null;t.cancel=true;if(mode==="cancelDropsPin")t.pin=false;break;
   case "finish":if(s.phase!=="running"||(s.owner!==a&&mode!=="foreignFinish"))return null;t.phase="finished";t.owner=-1;break;
   case "finish_idle":if(!s.cancel||!["ready","parked"].includes(s.phase))return null;t.phase="finished";break;
   case "cleanup_begin":if(s.phase!=="finished"||s.cleanup!=="none"||(s.pending&&mode!=="cleanupWithDebt"))return null;t.cleanup="running";break;
   case "cleanup_ok":case "cleanup_fail":if(s.cleanup!=="running")return null;t.cleanup=op==="cleanup_ok"?"ok":"failed";break;
   case "release":if(s.phase!=="finished"||(s.cleanup!=="ok"&&!(mode==="failedRelease"&&s.cleanup==="failed"))||s.pending)return null;return {...init,gen:s.gen};
   default:throw Error("unknown op");
  }return t;
 }
 function bad(s,t,[op,a,g,e]){
  if(op!=="admit"&&g!==s.gen)return "stale generation accepted";
  if(["wake","ack"].includes(op)&&e!==s.epoch)return "stale epoch accepted";
  if(op==="claim"&&s.owner!==-1)return "carrier overwritten";
  if(["park","finish"].includes(op)&&s.owner!==a)return "foreign worker transition";
  if(op==="park"&&s.pending)return "park with unresolved callback debt";
  if(op==="wake"&&s.cancel)return "cancelled wake admitted";
  if(t.pin!==(t.phase!=="free"))return "pin conservation";
  if((t.phase==="running")!==(t.owner>=0))return "carrier conservation";
  if(t.pending&~t.registered)return "unregistered callback debt";
  if(t.cleanup!=="none"&&(t.phase!=="finished"||t.pending!==0||t.owner!==-1))return "cleanup before physical drain";
  if(op==="release"&&(s.cleanup!=="ok"||s.pending||s.owner!==-1))return "release without successful cleanup";
  return "";
 }
 const q=[{s:init,t:[]}],seen=new Set([JSON.stringify(init)]);let accepted=0,denied=0,failed=0;
 for(let i=0;i<q.length;i++){const {s,t}=q[i];if(s.cleanup==="failed")failed++;
  for(const op of ops){const next=step(s,op);if(!next){denied++;continue;}accepted++;const why=bad(s,next,op);if(why)return {why,trace:[...t,op]};const k=JSON.stringify(next);if(!seen.has(k)){seen.add(k);q.push({s:next,t:[...t,op]});}}
 }
 return {states:q.length,accepted,denied,quarantined:failed};
}
function verify(){
 const baseline=explore();if(baseline.why)throw Error(JSON.stringify(baseline));
 const mutations={};for(const mode of ["staleGeneration","doubleClaim","staleEpoch","wakeCancelled","cancelDropsPin","failedRelease","foreignPark","foreignFinish","parkWithDebt","cleanupWithDebt"]){const r=explore(mode);if(!r.why)throw Error("undetected "+mode);mutations[mode]=r;}
 return {baseline,mutations};
}
const report=verify();
if(report.baseline.states!==447||report.baseline.accepted!==846||report.baseline.denied!==21951||report.baseline.quarantined!==32)throw Error("coverage changed");
console.log(JSON.stringify(report));
