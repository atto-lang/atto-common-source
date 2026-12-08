function verifyDrain(){
 const MAX=7,policy={threshold:2,interval:3,base:1,cap:2};
 const initial={now:0,c:0,d:0,since:0,retry:0,delay:1,drain:false,closed:false,failed:false,unknown:false};
 const sat=(a,b)=>Math.min(MAX,a+b);
 const deadline=s=>s.closed||s.failed||s.unknown||s.c===s.d?null:Math.max(s.now,s.retry,s.drain||s.c-s.d>=policy.threshold?s.now:sat(s.since,policy.interval));
 function step(s,e,mutant){
  const n={...s};
  if(s.closed||s.failed||s.unknown)return s;
  if(e==="close"){if(s.drain&&(s.c===s.d||mutant==="close-dirty"))n.closed=true;return n;}
  if(e==="drain"){n.drain=true;return n;}
  if(e==="advance"){n.now=sat(s.now,1);return n;}
  if(e==="put"){if((!s.drain||mutant==="admit-after-drain")&&s.c<MAX&&s.now<MAX){if(s.c===s.d)n.since=s.now;n.c++;}return n;}
  if(s.c===s.d||s.now===MAX)return s;
  if(s.now<s.retry&&mutant!=="ignore-backoff")return s;
  if(!s.drain&&s.c-s.d<policy.threshold&&s.now-s.since<policy.interval)return s;
  if(e==="success"){n.d=s.c;n.retry=0;n.delay=policy.base;}
  if(e==="retry"){n.retry=sat(s.now,s.delay);n.delay=Math.min(policy.cap,s.delay*2);if(mutant==="credit-failure")n.d=s.c;}
  if(e==="unknown"){n.unknown=true;}
  if(e==="error"){n.failed=true;}
  return n;
 }
 function check(mutant){
  let edges=0,assertions=0;const key=JSON.stringify,seen=new Set([key(initial)]),q=[initial];
  function a(ok){assertions++;if(!ok)throw Error("invariant");}
  for(let i=0;i<q.length;i++){
   const s=q[i];
   for(const e of ["close","drain","advance","put","success","retry","unknown","error"]){
    const n=step(s,e,mutant);edges++;
    a(n.d>=s.d&&n.d<=n.c);a(!s.drain||n.c===s.c);a(!n.closed||n.drain&&n.d===n.c);a(!s.closed&&!s.failed&&!s.unknown||key(n)===key(s));
    if(e==="retry")a(n.d===s.d);
    if(s.now<s.retry&&e==="success")a(n.d===s.d);
    if(n.d!==s.d)a(e==="success"&&s.now>=s.retry);
    const due=deadline(n);if(due!==null){a(due>=n.now&&due>=n.retry);if(n.drain)a(due===Math.max(n.now,n.retry));}
    if(!seen.has(key(n))){seen.add(key(n));q.push(n);}
   }
  }
  return {states:q.length,edges,assertions};
 }
 const original=check(null);let mutants=0;
 for(const m of ["close-dirty","admit-after-drain","ignore-backoff","credit-failure"]){let rejected=false;try{check(m)}catch(e){rejected=true;}if(!rejected)throw Error(m);mutants++;}
 return {...original,mutants};
}
console.log(JSON.stringify(verifyDrain()));
