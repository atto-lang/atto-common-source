// MODEL_ONLY: one reusable frame slot, two frame generations and three park epochs.
// Serialized transition contract. Callback acknowledgement and finish are trusted physical events;
// no runtime refinement, scheduler progress or weak-memory proof is claimed.
function verifyWakeEpoch(){
 const init={gen:0,epoch:0,phase:"free",pin:false,callback:false,woken:false,cancel:false};
 const ops=["admit","park","wake","ack","cancel","finish","release"];
 function step(s,op,g,e,mut){
  const n={...s};
  if(op!=="admit"&&(s.phase==="free"||g!==s.gen&&mut!=="staleGeneration"))return null;
  if((op==="wake"||op==="ack")&&e!==s.epoch&&mut!=="staleEpoch")return null;
  switch(op){
   case "admit":if(s.phase!=="free"||s.gen===2)return null;return {...init,gen:s.gen+1,phase:"running",pin:true};
   case "park":if(s.phase!=="running"||s.callback||s.cancel||s.epoch===3)return null;n.epoch++;n.phase="parked";n.callback=true;n.woken=false;break;
   case "wake":if(s.phase!=="parked"||!s.callback||s.cancel&&mut!=="wakeAfterCancel"||s.woken)return null;n.phase="running";n.woken=true;break;
   case "ack":if(!s.callback)return null;n.callback=false;break;
   case "cancel":if(s.cancel||s.phase==="done")return null;n.cancel=true;break;
   case "finish":if(s.phase==="done"||s.phase==="parked"&&!s.cancel)return null;n.phase="done";break;
   case "release":if(s.phase!=="done"||s.callback&&mut!=="earlyRelease")return null;return {...init,gen:s.gen};
   default:throw Error("unknown operation");
  }return n;
 }
 function bad(s,n,op,g,e){
  if(op!=="admit"&&g!==s.gen)return "stale frame generation";
  if(["wake","ack"].includes(op)&&e!==s.epoch)return "stale suspension epoch";
  if(op==="wake"&&s.cancel)return "cancelled frame resumed";
  if(op==="release"&&(s.callback||s.phase!=="done"))return "release before callback quiescence";
  if(n.pin!==(n.phase!=="free"))return "image pin conservation";
  if(op!=="admit"&&op!=="release"&&n.gen!==s.gen)return "frame generation changed";
  if(op==="park"&&n.epoch!==s.epoch+1)return "epoch not monotonic";
  return "";
 }
 function explore(mut=""){
  const queue=[{s:init,t:[]}],seen=new Set([JSON.stringify(init)]);let attempts=0,accepted=0;
  for(let k=0;k<queue.length;k++){const {s,t}=queue[k];for(const op of ops)for(let g=0;g<=2;g++)for(let e=0;e<=3;e++){
   attempts++;const n=step(s,op,g,e,mut);if(!n)continue;accepted++;const trace=[...t,[op,g,e]],why=bad(s,n,op,g,e);if(why)return {why,trace};
   const key=JSON.stringify(n);if(!seen.has(key)){seen.add(key);queue.push({s:n,t:trace});}
  }}return {states:seen.size,attempts,accepted,denied:attempts-accepted};
 }
 const baseline=explore();if(baseline.why)throw Error(JSON.stringify(baseline));
 const mutations={};for(const m of ["staleGeneration","staleEpoch","wakeAfterCancel","earlyRelease"]){mutations[m]=explore(m);if(!mutations[m].why)throw Error("undetected "+m);}
 return {baseline,mutations};
}
console.log(JSON.stringify(verifyWakeEpoch()));
