// Abstract finite receipt accounting and generation reuse, not production refinement.
function verify(){
 const initial=g=>({g,retired:false,published:false,stage:[0,0],failed:[0,0],owner:[0,0],credit:[0,0]});
 const key=JSON.stringify,copy=s=>JSON.parse(key(s));
 const ops=[];
 for(let g=0;g<=4;g++){
  for(let slot=0;slot<2;slot++){for(let failure=0;failure<2;failure++)ops.push({op:"complete",g,slot,failure});ops.push({op:"callback",g,slot});}
  for(const op of ["retire","publish","reset"])ops.push({op,g,slot:0});
 }
 function step(s,a,mut="none"){
  if(s.g!==a.g&&!(mut==="stale-reset"&&a.op==="reset"))return null;
  let t=copy(s),i=a.slot;
  switch(a.op){
   case "complete":if(t.stage[i]!==0)return null;t.stage[i]=1;t.failed[i]=a.failure;break;
   case "callback":if(t.stage[i]!==1)return null;t.stage[i]=2;if(!t.retired){t.owner[i]=1;t.credit[i]=t.failed[i];}break;
   case "retire":if(t.retired)return null;t.retired=true;t.owner=t.owner.map(o=>o===0?2:o);break;
   case "publish":if(!t.retired||t.published||t.stage.includes(0))return null;t.published=true;t.credit=t.credit.map((c,j)=>t.owner[j]===2?t.failed[j]:c);break;
   case "reset":if(!t.published||t.g===3&&mut!=="exhausted-reset"||mut!=="ignore-callback"&&t.stage.some(x=>x!==2))return null;return initial(t.g+1);
   default:return null;
  }
  return t;
 }
 function allowed(s,a){
  if(a.g!==s.g)return false;
  const done=s.stage.filter(x=>x>0).length,delivered=s.stage.filter(x=>x===2).length;
  return a.op==="complete"?s.stage[a.slot]===0:a.op==="callback"?s.stage[a.slot]===1:a.op==="retire"?!s.retired:a.op==="publish"?s.retired&&!s.published&&done===2:a.op==="reset"&&s.g<3&&s.published&&delivered===2;
 }
 function invariant(s){
  return s.g>=1&&s.g<=3&&(!s.published||s.retired&&s.stage.every(x=>x>0))&&s.stage.every((x,i)=>x>=0&&x<=2&&(x!==0||s.failed[i]===0)&&(!s.retired||s.owner[i]!==0)&&(s.owner[i]!==1||x===2)&&(s.owner[i]!==2||s.retired)&&s.credit[i]===s.failed[i]*Number(s.owner[i]===1||s.owner[i]===2&&s.published));
 }
 let states=[initial(1)],seen=new Set(states.map(key)),admit=0,deny=0,resets=0,mutants={"stale-reset":0,"exhausted-reset":0,"ignore-callback":0};
 for(let k=0;k<states.length;k++){
  let s=states[k];
  for(const a of ops){
   let t=step(s,a),ok=allowed(s,a);if(!!t!==ok)throw Error("oracle mismatch");
   if(!t){deny++;for(const m of Object.keys(mutants))if(step(s,a,m))mutants[m]++;continue}
   admit++;if(!invariant(t))throw Error("invariant");
   if(a.op==="reset"){resets++;if(t.g!==s.g+1||step(t,a)!==null)throw Error("generation replay");}
   if(!seen.has(key(t))){seen.add(key(t));states.push(t);}
  }
 }
 // Cartesian-product check: use exact state keys for peer comparison; no
 // inference that a real concurrent implementation is atomic.
 let productChecks=0,peerMutants=0;
 for(const a of states)for(const b of states){
  for(const pool of [0,1]){
   const s=pool?b:a,peer=pool?a:b;
   const action={op:"reset",g:s.g,slot:0};
   const t=step(s,action);
   if(!t)continue;
   const product=pool?[peer,t]:[t,peer];
   if(key(product[1-pool])!==key(peer)||!invariant(product[pool]))throw Error("peer changed");
   const defective=initial(peer.g===3?1:peer.g+1);
   if(key(defective)!==key(peer))peerMutants++;
   productChecks++;
  }
 }
 if(!resets||!productChecks||!peerMutants||Object.values(mutants).some(x=>!x))throw Error("coverage");
 return {states:states.length,attempts:admit+deny,admit,deny,resets,mutants,productStates:states.length**2,productResetChecks:productChecks,peerMutants};
}
console.log(JSON.stringify(verify()));
