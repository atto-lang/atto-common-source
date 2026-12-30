// SOURCE_FREE_MODEL_ONLY. Single sequential carrier abstraction; finite generations; one defer and one recover.
// Cancellation arbitration modeled before unwind selection; fatal quarantine is deliberately not reclaimable.
// No production scheduler, ordinary throw search, resource destructors, actual pins or allocation proof.
function verifyRetirement(){
 const assert=(x,m)=>{if(!x)throw Error(m)};
 const fresh=(g=0)=>({g,p:"free",cancel:false,cause:"",d:0,r:0,pin:false,charge:0,result:0});
 const ops=["admit","take","park","cancel","registerD","registerR","pin","unpin","finish","raise","fatal","invokeD","dropD","invokeR","dropR","settle","release"];
 function step(s,op,ticket,owner=true){
  if(!owner||ticket!==s.g)return null;
  const n={...s};
  switch(op){
   case "admit":if(s.p!=="free"||s.g===2)return null;return {...fresh(s.g+1),p:"ready",charge:1};
   case "take":if(!["ready","parked"].includes(s.p))return null;n.p=s.cancel?"unwind":"run";if(s.cancel)n.cause="cancel";break;
   case "park":if(s.p!=="run"||s.cancel)return null;n.p="parked";break;
   case "cancel":if(!["ready","run","parked"].includes(s.p)||s.cancel)return null;n.cancel=true;break;
   case "registerD":if(s.p!=="run"||s.cancel||s.d)return null;n.d=1;break;
   case "registerR":if(s.p!=="run"||s.cancel||s.r)return null;n.r=1;break;
   case "pin":if(s.p!=="run"||s.cancel||s.pin)return null;n.pin=true;break;
   case "unpin":if(!s.pin||s.p==="free")return null;n.pin=false;break;
   case "finish":case "raise":if(s.p!=="run")return null;n.p="unwind";n.cause=s.cancel?"cancel":op==="finish"?"return":"raise";n.result=n.cause==="return"?42:0;break;
   case "fatal":if(!["run","unwind"].includes(s.p))return null;n.p="quarantine";n.cause="fatal";n.result=0;break;
   case "invokeD":if(s.p!=="unwind"||s.d!==1)return null;n.d=2;break;
   case "dropD":if(s.p!=="unwind"||s.d!==2)return null;n.d=3;break;
   case "invokeR":if(s.p!=="unwind"||s.cause!=="raise"||s.r!==1||![0,3].includes(s.d))return null;n.r=2;n.result=7;break;
   case "dropR":if(s.p!=="unwind"||![0,3].includes(s.d)||!(s.r===2||(s.r===1&&s.cause!=="raise")))return null;n.r=3;break;
   case "settle":if(s.p!=="unwind"||![0,3].includes(s.d)||![0,3].includes(s.r))return null;n.p="quiescing";break;
   case "release":if(s.p!=="quiescing"||s.pin)return null;return fresh(s.g);
   default:throw Error("unknown op");
  }
  return n;
 }
 function invariant(s){
  assert(s.charge===Number(s.p!=="free"),"charge");
  assert(s.p!=="free"||(!s.pin&&!s.d&&!s.r&&!s.cancel&&!s.result),"dirty free");
  assert(s.p!=="quiescing"||([0,3].includes(s.d)&&[0,3].includes(s.r)),"early settle");
  assert(s.cause!=="cancel"||s.result===0,"recovered cancellation");
  assert(s.cause!=="return"||s.result===42,"changed normal return");
  assert(s.r!==2||s.cause==="raise"||s.p==="quarantine","invalid recover");
 }
 const q=[fresh()],seen=new Set([JSON.stringify(q[0])]);let attempts=0,accepted=0,denied=0,foreign=0,stale=0;
 for(let i=0;i<q.length;i++){
  const s=q[i];invariant(s);
  for(const op of ops){
   for(const owner of [true,false])for(const ticket of [0,1,2]){
    attempts++;const t=step(s,op,ticket,owner);
    if(!owner){assert(!t,"foreign accepted");foreign++}
    if(ticket!==s.g){assert(!t,"stale accepted");stale++}
    if(!t){denied++;continue}accepted++;invariant(t);
    assert(t.g===s.g+(op==="admit"?1:0),"generation");
    if(s.charge&&!t.charge)assert(op==="release"&&s.p==="quiescing"&&!s.pin,"early refund");
    if(s.p==="quarantine")assert(t.p==="quarantine"&&t.charge===1,"quarantine freed");
    const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
   }
  }
 }
 let controls=0;
 const trace=(seq)=>{let s=fresh();for(const op of seq){const t=step(s,op,s.g);assert(t,"control failed "+op);s=t}return s};
 const check=(s,op)=>{assert(!step(s,op,s.g),"negative control "+op);controls++};
 const parked=trace(["admit","take","registerD","registerR","pin","park","cancel"]);
 check(parked,"release");check(parked,"park");
 const u=step(parked,"take",parked.g);check(u,"invokeR");check(u,"settle");
 const done=trace(["admit","take","registerD","registerR","pin","park","cancel","take","invokeD","dropD","dropR","settle"]);
 check(done,"release");check(done,"invokeD");
 const cleared=step(step(done,"unpin",done.g),"release",done.g);assert(cleared.charge===0,"refund");
 const reused=step(cleared,"admit",cleared.g);assert(!step(reused,"take",cleared.g),"stale reuse");controls++;
 const fatal=trace(["admit","take","registerD","fatal"]);check(fatal,"release");
 return {states:q.length,attempts,accepted,denied,foreign_denials:foreign,stale_denials:stale,negative_controls:controls};
}
console.log(JSON.stringify(verifyRetirement()));
