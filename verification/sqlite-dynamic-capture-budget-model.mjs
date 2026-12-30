function verify(){
 const limit=5, initial={live:[false,false],capture:[0,0],used:0};const key=JSON.stringify;
 function step(s,i,e,m){const n={live:[...s.live],capture:[...s.capture],used:s.used};const live=2;
 if(e==="open"&&!s.live[i]&&s.used+live<=limit){n.live[i]=true;n.used+=live;}
 if(e==="capture"&&s.live[i]&&!s.capture[i]&&(s.used+1<=limit||m==="oversubscribe")){n.capture[i]=1;n.used++;}
 if(e==="repeat"&&s.capture[i]&&m==="double-charge")n.used++;
 if(["cancel","publish","fail","exhaust"].includes(e)&&s.capture[i]){n.capture[i]=0;if(m!=="leak"||e!=="fail")n.used--;}
 if(e==="close"&&s.live[i]){n.live[i]=false;n.used-=live+s.capture[i];n.capture[i]=0;}
 if(e==="deny"&&s.capture[i]&&m==="release-live")n.used--;
 return n;}
 function check(m){const q=[initial],seen=new Set([key(initial)]);let transitions=0,assertions=0;const a=x=>{assertions++;if(!x)throw Error("invariant")};for(let j=0;j<q.length;j++)for(let i=0;i<2;i++)for(const e of ["open","capture","repeat","cancel","publish","fail","exhaust","close","deny"]){const s=q[j],n=step(s,i,e,m);transitions++;a(n.used>=0&&n.used<=limit);a(n.used===n.live.filter(Boolean).length*2+n.capture[0]+n.capture[1]);a(n.capture.every((x,k)=>!x||n.live[k]));if(e==="deny"||e==="repeat")a(key(n)===key(s));if(!seen.has(key(n))){seen.add(key(n));q.push(n);}}return {states:q.length,transitions,assertions};}
 const r=check(null);let rejected=0;for(const m of ["oversubscribe","double-charge","leak","release-live"]){let fail=false;try{check(m)}catch(e){fail=true}if(!fail)throw Error(m);rejected++;}return {...r,rejected};}
console.log(JSON.stringify(verify()));
