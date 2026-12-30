function ownershipModel(){
 const initial={lock:0,live:[false,false],generation:0,published:0,dirty:[false,false]};
 const key=JSON.stringify;
 function step(s,e,mutant){
  const [type,id]=e,i=id-1,n={...s,live:[...s.live],dirty:[...s.dirty]};
  if(type==="open"){
   if(s.live[i]||s.generation===3||s.lock&&mutant!=="double-owner")return s;
   n.lock=id;n.live[i]=true;n.generation++;n.dirty[i]=false;
  }else if(type==="put"){
   if(!s.live[i]||s.lock!==id)return s;n.dirty[i]=true;
  }else if(type==="publish"){
   if(!s.live[i]||(s.lock!==id&&mutant!=="stale-publication"))return s;
   n.published=s.generation;n.dirty[i]=false;
  }else if(type==="stale"){
   if(mutant==="stale-publication"&&!s.live[i]&&s.lock&&s.lock!==id)n.published=s.generation;
   else return s;
  }else if(type==="close"||type==="kill"){
   if(!s.live[i]||s.lock!==id)return s;
   if(type==="close"&&s.dirty[i]&&mutant!=="dirty-graceful-close")return s;
   n.live[i]=false;n.dirty[i]=false;if(mutant!=="leaked-lock"||type!=="kill")n.lock=0;
  }
  return n;
 }
 function check(mutant){
  const seen=new Set([key(initial)]),q=[initial];let transitions=0,assertions=0;
  const assert=x=>{assertions++;if(!x)throw Error("invariant")};
  for(let i=0;i<q.length;i++){const s=q[i];
   for(const type of ["open","put","publish","stale","close","kill"])for(const id of [1,2]){
    const n=step(s,[type,id],mutant);transitions++;
    assert(n.live.filter(Boolean).length<=1);
    assert((n.lock===0)===!n.live.some(Boolean));
    assert(n.lock===0||n.live[n.lock-1]);
    assert(n.published>=s.published&&n.published<=n.generation);
    if(n.published!==s.published)assert(type==="publish"&&s.lock===id&&s.live[id-1]);
    if(type==="close"&&s.dirty[id-1])assert(key(n)===key(s));
    if(type==="open"&&s.lock)assert(key(n)===key(s));
    if(type==="kill"&&s.lock===id)assert(n.lock===0&&!n.live[id-1]);
    if(!seen.has(key(n))){seen.add(key(n));q.push(n);}
   }
  }
  return {states:q.length,transitions,assertions};
 }
 const original=check(null);let rejected=0;
 for(const m of ["double-owner","stale-publication","dirty-graceful-close","leaked-lock"]){let fail=false;try{check(m)}catch(e){fail=true}if(!fail)throw Error("survived "+m);rejected++;}
 return {...original,rejected};
}
console.log(JSON.stringify(ownershipModel()));
