// SOURCE_FREE_MODEL_ONLY: finite exhaustive exploration of serialized abstract transitions.
// Two immutable image identities, two invocation slots, route epochs 1..4. Cancel/finish
// represent physical quiescence, not merely a request; no C/Java memory-model refinement,
// scheduler liveness, dynamic allocator or source-guest execution is claimed.
function verifyDeploymentLease(){
 const init={route:0,epoch:1,images:["live","staged"],pins:[0,0],frames:[null,null]};
 const key=JSON.stringify;
 const actions=[];
 for(let i=0;i<2;i++){actions.push(["stage",i],["retire",i],["unload",i],["begin",i],["park",i],["resume",i],["finish",i],["cancel",i]);for(let e=0;e<=4;e++)actions.push(["publish",i,e]);}
 function step(s,a,mut){
  const [op,i,e]=a,n={...s,images:[...s.images],pins:[...s.pins],frames:s.frames.map(x=>x&&{...x})},f=s.frames[i];
  switch(op){
   case "stage":if(s.images[i]!=="staged")return null;n.images[i]="live";break;
   case "publish":if((e!==s.epoch&&mut!=="stalePublication")||s.epoch===4||s.route===i||(s.images[i]!=="live"&&!(mut==="routeRetiring"&&s.images[i]==="retiring")))return null;n.route=i;n.epoch++;break;
   case "retire":if(s.route===i||s.images[i]!=="live")return null;n.images[i]="retiring";break;
   case "unload":if(s.images[i]!=="retiring"||(s.pins[i]!==0&&mut!=="earlyUnload"))return null;n.images[i]="unloaded";break;
   case "begin":if(f||s.images[s.route]!=="live")return null;n.frames[i]={phase:"running",image:s.route};n.pins[s.route]++;break;
   case "park":if(f?.phase!=="running")return null;n.frames[i].phase="parked";if(mut==="dropParkPin")n.pins[f.image]--;break;
   case "resume":if(f?.phase!=="parked")return null;n.frames[i].phase="running";if(mut==="resumeNewImage"&&s.route!==f.image){n.frames[i].image=s.route;n.pins[f.image]--;n.pins[s.route]++;}break;
   case "finish":if(f?.phase!=="running")return null;n.frames[i]=null;n.pins[f.image]--;break;
   case "cancel":if(!f)return null;n.frames[i]=null;n.pins[f.image]--;break;
   default:throw Error("unknown action");
  }return n;
 }
 function violation(s,n,a){
  const [op,i,e]=a;if(n.images[n.route]!=="live")return "published image is not live";
  if(op==="publish"&&(e!==s.epoch||n.epoch!==s.epoch+1))return "stale or nonmonotonic publication";
  if(op!=="publish"&&(n.epoch!==s.epoch||n.route!==s.route))return "route changed outside publication";
  for(let j=0;j<2;j++){
   const count=n.frames.filter(f=>f?.image===j).length;
   if(n.pins[j]!==count||n.pins[j]<0)return "pin conservation";
   if(count&&["staged","unloaded"].includes(n.images[j]))return "frame retained unavailable image";
   if(s.images[j]==="unloaded"&&n.images[j]!=="unloaded")return "unloaded identity reused";
   if(s.frames[j]&&n.frames[j]&&s.frames[j].image!==n.frames[j].image)return "mixed generation within frame";
  }return "";
 }
 function explore(mut=""){
  const states=[{s:init,trace:[]}],seen=new Set([key(init)]);let attempts=0,accepted=0,denied=0;
  for(let k=0;k<states.length;k++){const {s,trace}=states[k];for(const a of actions){attempts++;const n=step(s,a,mut);if(!n){denied++;continue;}accepted++;const why=violation(s,n,a);if(why)return {why,trace:[...trace,a]};const id=key(n);if(!seen.has(id)){seen.add(id);states.push({s:n,trace:[...trace,a]});}}}
  return {states:seen.size,attempts,accepted,denied};
 }
 const baseline=explore();if(baseline.why)throw Error(JSON.stringify(baseline));
 const mutations={};for(const m of ["stalePublication","routeRetiring","earlyUnload","dropParkPin","resumeNewImage"]){mutations[m]=explore(m);if(!mutations[m].why)throw Error("undetected "+m);}
 return {baseline,mutations};
}
console.log(JSON.stringify(verifyDeploymentLease()));
