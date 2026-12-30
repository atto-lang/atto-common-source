// MODEL_ONLY two receipt slots, two issuances per slot, one independent logical debt.
// Exhaustive serialized interleavings, including stale generations; no OS or weak-memory proof.
function explore(mutant="none"){
 const initial={slots:[{g:0,p:0},{g:0,p:0}],closed:false,failed:false,debt:1,retired:false};
 const queue=[initial], seen=new Set([JSON.stringify(initial)]);
 const ops=[["close"],["finish"],["retire"]];
 for(let i=0;i<2;i++){ops.push(["enroll",i]);for(let g=0;g<=2;g++)for(const k of ["cancel","settle","quarantine"])ops.push([k,i,g]);}
 let edges=0,denials=0,retired=0,quarantined=0;
 for(let at=0;at<queue.length;at++){
  const a=queue[at];if(a.retired)retired++;if(a.failed)quarantined++;
  for(const [k,i,g] of ops){
   const b=JSON.parse(JSON.stringify(a)), s=b.slots[i];let ok=false;
   if(k==="close"&&!b.closed){b.closed=true;ok=true}
   if(k==="finish"&&b.debt){b.debt=0;ok=true}
   if(k==="retire"&&b.closed&&!b.failed&&(mutant==="ignoreDebt"||!b.debt)&&b.slots.every(x=>x.p===0)){b.retired=true;ok=true}
   if(k==="enroll"&&!b.closed&&!b.failed&&s.p===0&&s.g<2){s.g++;s.p=1;ok=true}
   if(["cancel","settle","quarantine"].includes(k)&&(s.g===g||mutant==="stale")&&(s.p===1||s.p===2)){
    if(k==="cancel"&&!b.failed&&s.p===1){s.p=mutant==="cancelRefund"?0:2;ok=true}
    if(k==="settle"&&(!b.failed||mutant==="quarantineRefund")){s.p=0;ok=true}
    if(k==="quarantine"){s.p=3;b.failed=true;ok=true}
   }
   if(!ok){denials++;if(JSON.stringify(a)!==JSON.stringify(b))throw Error("denial changed state");continue}
   edges++;
   if(a.closed&&!b.closed||a.failed&&!b.failed||a.retired&&!b.retired)throw Error("monotonic");
   if(b.retired&&(!b.closed||b.failed||b.debt||b.slots.some(x=>x.p!==0)))throw Error("premature retirement");
   if(i!==undefined&&JSON.stringify(a.slots[1-i])!==JSON.stringify(b.slots[1-i]))throw Error("peer changed");
   if(["cancel","settle","quarantine"].includes(k)&&a.slots[i].g!==g)throw Error("stale accepted");
   if(k==="cancel"&&b.slots[i].p!==2)throw Error("cancel refunded");
   if(k==="settle"&&a.failed)throw Error("quarantine refunded");
   if(b.slots.some(x=>x.p===3)&&!b.failed)throw Error("quarantine lost");
   const key=JSON.stringify(b);if(!seen.has(key)){seen.add(key);queue.push(b)}
  }
 }
 return {states:queue.length,edges,denials,retired,quarantined};
}
const result=explore();
if(JSON.stringify(result)!=="{\"states\":333,\"edges\":1022,\"denials\":6637,\"retired\":9,\"quarantined\":128}")throw Error("coverage mismatch");
for(const mutant of ["ignoreDebt","stale","cancelRefund","quarantineRefund"]){let caught=false;try{explore(mutant)}catch(e){caught=true;console.log(mutant+": "+e.message)}if(!caught)throw Error("undetected mutation "+mutant)}
console.log(JSON.stringify({...result,controls:4}));
