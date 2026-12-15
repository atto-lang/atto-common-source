function model(){
 const init={c:0,d:0,cut:0,remaining:0,drain:false,closed:false,failed:false};
 const key=JSON.stringify;
 function step(s,e,m){if(s.closed||s.failed)return s;let n={...s};
 if(e==="write"&&!s.drain&&s.c<5){n.c++;if(s.remaining&&m==="mutable-capture")n.cut=n.c;}
 if(e==="start"&&!s.remaining&&s.c>s.d){n.cut=s.c;n.remaining=3;}
 if(e==="batch"&&s.remaining){n.remaining--;if(!n.remaining)n.d=m==="credit-live"?n.c:n.cut;else if(m==="credit-partial")n.d=n.cut;}
 if(e==="cancel"&&s.remaining){n.remaining=0;n.cut=0;if(m==="credit-cancel")n.d=s.c;}
 if(e==="unknown"&&s.remaining){n.remaining=0;n.failed=true;}
 if(e==="drain")n.drain=true;
 if(e==="close"&&s.drain&&(!s.remaining&&s.c===s.d||m==="close-dirty"))n.closed=true;
 return n;}
 function check(m){const seen=new Set([key(init)]),q=[init];let edges=0,assertions=0;const a=x=>{assertions++;if(!x)throw Error("invariant")};
 for(let i=0;i<q.length;i++){const s=q[i];for(const e of ["write","start","batch","cancel","unknown","drain","close"]){const n=step(s,e,m);edges++;
 a(n.d>=s.d&&n.d<=n.c);a(!n.remaining||n.cut<=n.c&&n.cut>=n.d);a(!s.remaining||!n.remaining||n.cut===s.cut);a(!n.closed||n.drain&&n.c===n.d&&!n.remaining);a(!s.closed&&!s.failed||key(n)===key(s));a(!s.drain||n.c===s.c);
 if(n.d!==s.d)a(e==="batch"&&s.remaining===1&&n.d===s.cut);
 if(e==="cancel"||e==="unknown")a(n.d===s.d);
 if(!seen.has(key(n))){seen.add(key(n));q.push(n);}
 }}return {states:q.length,edges,assertions}}
 const r=check(null);let rejected=0;for(const m of ["mutable-capture","credit-live","credit-partial","credit-cancel","close-dirty"]){let failed=false;try{check(m)}catch(e){failed=true}if(!failed)throw Error("mutant survived "+m);rejected++}return {...r,rejected};
}
console.log(JSON.stringify(model()));
