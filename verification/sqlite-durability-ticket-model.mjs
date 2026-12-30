function verifyTickets(){
 const initial={now:0,c:0,d:0,id:0,next:1,target:0,expires:0,w:0};
 const key=JSON.stringify;
 // w: 0 pending, 1 durable, 2 expired, 3 cancelled, 4 unknown
 function step(s,e,m){let n={...s};if(e==="advance"&&s.now<4){n.now++;if(n.id&&n.w===0&&n.now>=n.expires&&m!=="ignore-expiry")n.w=2;}
 if(e==="write"&&s.c<3)n.c++;
 if(e==="request"&&!s.id&&s.now<4&&s.next<=3){n.id=n.next++;n.target=n.c;n.expires=n.now+1;n.w=n.d>=n.target?1:0;}
 if(e==="publish"&&s.d<s.c){n.d++;if(n.id&&(n.w===0||m==="rewrite-terminal")&&n.d>=n.target)n.w=1;}
 if(e==="cancel"&&s.id&&s.w===0){n.w=3;if(m==="cancel-write")n.c=n.d;}
 if(e==="unknown"&&s.id&&s.w===0)n.w=4;
 if(e==="release"&&s.id&&(s.w!==0||m==="release-pending"))n.id=0;
 return n;}
 function run(m){let q=[initial],seen=new Set([key(initial)]),edges=0,assertions=0;const a=x=>{assertions++;if(!x)throw Error("invariant");};for(let i=0;i<q.length;i++){let s=q[i];for(const e of ["advance","write","request","publish","cancel","unknown","release"]){let n=step(s,e,m);edges++;a(n.c>=s.c&&n.d>=s.d&&n.d<=n.c);a(!n.id||n.w!==1||n.d>=n.target);a(!n.id||n.w!==0||n.now<n.expires);if(s.id&&n.id===s.id){a(n.target===s.target&&n.expires===s.expires);if(s.w!==0)a(n.w===s.w);}if(e==="release"&&s.id&&s.w===0)a(n.id===s.id);if(e==="cancel")a(n.c===s.c&&n.d===s.d);if(!seen.has(key(n))){seen.add(key(n));q.push(n);}}}return {states:q.length,edges,assertions};}
 const r=run(null);let rejected=0;for(const m of ["ignore-expiry","rewrite-terminal","cancel-write","release-pending"]){let bad=false;try{run(m)}catch(e){bad=true;}if(!bad)throw Error(m);rejected++;}return {...r,rejected};
}
console.log(JSON.stringify(verifyTickets()));
