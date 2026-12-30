// MODEL_ONLY: two immutable image identities, two frame slots, two slot generations,
// three route epochs. Serialized abstract transitions; trusted callback acknowledgement
// and finish represent physical completion. No scheduler liveness or memory model proof.
function verifyCancelQuiescence(){
 const initial={route:0,epoch:1,retired:[false,false],unloaded:[false,false],pin:[0,0],frames:[null,null],next:[0,0]};
 const actions=[["publish",0],["publish",1],["retire",0],["retire",1],["unload",0],["unload",1]];
 for(let i=0;i<2;i++){actions.push(["begin",i]);for(let g=0;g<=2;g++)for(const op of ["park","wake","cancel","observe","ack","finish","release"])actions.push([op,i,g]);}
 function step(s,a,mut){
  const [op,i,g]=a,n=JSON.parse(JSON.stringify(s)),f=s.frames[i],nf=n.frames[i];
  if(["park","wake","cancel","observe","ack","finish","release"].includes(op)&&(!f||(g!==f.gen&&mut!=="staleGeneration")))return null;
  switch(op){
   case "publish":if(i===s.route||s.epoch===3||s.retired[i])return null;n.route=i;n.epoch++;break;
   case "retire":if(i===s.route||s.retired[i])return null;n.retired[i]=true;break;
   case "unload":if(!s.retired[i]||s.unloaded[i]||s.pin[i]!==0)return null;n.unloaded[i]=true;break;
   case "begin":if(f||s.next[i]>=2)return null;n.next[i]++;n.frames[i]={gen:n.next[i],image:s.route,phase:"running",cancel:false,observed:false,callback:false};n.pin[s.route]++;break;
   case "park":if(f.phase!=="running"||f.cancel||f.callback)return null;nf.phase="parked";nf.callback=true;break;
   case "wake":if(f.phase!=="parked"||f.cancel&&mut!=="wakeAfterCancel")return null;nf.phase="running";break;
   case "cancel":if(f.cancel||f.phase==="quiescent")return null;nf.cancel=true;if(mut==="cancelDropsPin"){n.frames[i]=null;n.pin[f.image]--;}break;
   case "observe":if(!f.cancel||f.observed)return null;nf.observed=true;if(mut==="observerDropsPin"){n.frames[i]=null;n.pin[f.image]--;}break;
   case "ack":if(!f.callback)return null;nf.callback=false;break;
   case "finish":if(f.phase==="quiescent"||f.phase==="parked"&&!f.cancel)return null;nf.phase="quiescent";break;
   case "release":if(f.phase!=="quiescent"||f.callback&&mut!=="releaseWithCallback")return null;n.frames[i]=null;n.pin[f.image]--;break;
   default:throw Error("unknown operation");
  }return n;
 }
 function bad(s,n,a){const [op,i,g]=a,f=s.frames[i],nf=n.frames[i];if(f&&["park","wake","cancel","observe","ack","finish","release"].includes(op)&&g!==f.gen)return "stale frame generation accepted";if(f&&f.cancel&&op==="wake")return "cancelled frame resumed";if(f&&!nf&&(op!=="release"||f.phase!=="quiescent"||f.callback))return "frame released before physical quiescence";if(f&&nf&&(f.image!==nf.image||f.gen!==nf.gen))return "frame identity changed";for(let j=0;j<2;j++){const count=n.frames.filter(x=>x?.image===j).length;if(n.pin[j]!==count)return "pin conservation";if(n.unloaded[j]&&(count||!n.retired[j]||n.route===j))return "unload before quiescence";}return "";}
 function explore(mut=""){const queue=[{s:initial,trace:[]}],seen=new Set([JSON.stringify(initial)]);let attempts=0,accepted=0;for(let k=0;k<queue.length;k++){const {s,trace}=queue[k];for(const a of actions){attempts++;const n=step(s,a,mut);if(!n)continue;accepted++;const why=bad(s,n,a);if(why)return {why,trace:[...trace,a]};const key=JSON.stringify(n);if(!seen.has(key)){seen.add(key);queue.push({s:n,trace:[...trace,a]});}}}return {states:seen.size,attempts,accepted,denied:attempts-accepted};}
 const baseline=explore();if(baseline.why)throw Error(JSON.stringify(baseline));const mutations={};for(const m of ["staleGeneration","wakeAfterCancel","cancelDropsPin","observerDropsPin","releaseWithCallback"]){mutations[m]=explore(m);if(!mutations[m].why)throw Error("undetected "+m);}return {baseline,mutations};
}
console.log(JSON.stringify(verifyCancelQuiescence()));
