function checkAdaptive(){
 const init={live:2,extra:0,c:[0,0],d:[0,0],cut:[0,0],mode:[0,0],remaining:[0,0],drain:[false,false],wait:[0,0]};
 const key=JSON.stringify,limit=3;
 function step(s,i,e,m){const n=JSON.parse(key(s));let mode=s.mode[i];if(e==="advance"){n.wait[i]=Math.max(0,s.wait[i]-1);return n;}if(e==="drain"){n.drain[i]=true;return n;}
 if(e==="write"&&!s.drain[i]&&s.c[i]<2&&(mode!==1||m==="write-frozen")){n.c[i]++;return n;}
 if(e==="start"&&!mode&&!s.wait[i]&&s.c[i]>s.d[i]){
  if(!s.drain[i]&&(s.live+s.extra<limit||m==="oversubscribe")){n.mode[i]=2;n.extra++;}
  else if(m==="no-fallback")return s;
  else n.mode[i]=1;
  n.cut[i]=s.c[i];n.remaining[i]=2;
 }
 if(e==="batch"&&mode){n.remaining[i]--;if(!n.remaining[i]){n.d[i]=m==="credit-live"?n.c[i]:n.cut[i];n.mode[i]=0;n.extra-=mode===2?1:0;}else if(m==="credit-partial")n.d[i]=n.cut[i];}
 if(e==="cancel"&&mode){n.remaining[i]=0;n.mode[i]=0;n.extra-=mode===2?1:0;n.wait[i]=2;if(m==="credit-cancel")n.d[i]=n.cut[i];}
 return n;}
 function verify(m){const seen=new Set([key(init)]),q=[init];let edges=0,assertions=0,progress=0;const a=x=>{assertions++;if(!x)throw Error("invariant")};for(let j=0;j<q.length;j++){const s=q[j];for(let i=0;i<2;i++)for(const e of ["advance","drain","write","start","batch","cancel"]){const n=step(s,i,e,m);edges++;a(n.live+n.extra<=limit&&n.extra===n.mode.filter(x=>x===2).length);a(n.d[i]>=s.d[i]&&n.d[i]<=n.c[i]);a(!n.mode[i]||n.cut[i]<=n.c[i]&&n.remaining[i]>0);a(s.mode[i]!==1||n.c[i]===s.c[i]);if(s.mode[i]&&n.mode[i])a(n.cut[i]===s.cut[i]&&n.mode[i]===s.mode[i]);if(n.d[i]!==s.d[i])a(e==="batch"&&s.remaining[i]===1&&n.d[i]===s.cut[i]);if(e==="start"&&!s.mode[i]&&!s.wait[i]&&s.c[i]>s.d[i]){a(n.mode[i]!==0);progress++;let t=n;for(let k=0;k<2;k++)t=step(t,i,"batch",m);a(t.d[i]===n.cut[i]&&!t.mode[i]);}if(!seen.has(key(n))){seen.add(key(n));q.push(n);}}}return {states:q.length,edges,assertions,progress};}
 const r=verify(null);let rejected=0;for(const m of ["write-frozen","oversubscribe","no-fallback","credit-live","credit-partial","credit-cancel"]){let bad=false;try{verify(m)}catch(e){bad=true}if(!bad)throw Error("survived "+m);rejected++;}return {...r,rejected};}
console.log(JSON.stringify(checkAdaptive()));
