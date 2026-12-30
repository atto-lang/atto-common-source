function checkHeadroom(){
 const limit=5,cap=3,weights=[1,2,1],initial={p:0,t:0,stage:[0,0,0],capture:[0,0,0]},key=JSON.stringify;
 function step(s,i,e,m){
  const n={p:s.p,t:s.t,stage:[...s.stage],capture:[...s.capture]},w=weights[i],st=s.stage[i],c=s.capture[i];
  if(e==="preflight"&&st===0&&(s.p+w<=cap||m==="ignore-headroom")){n.p+=w;n.stage[i]=1;}
  if(e==="admit"&&st===1){if(s.t+w<=limit||m==="oversubscribe"){n.t+=w;n.stage[i]=2;}else{n.stage[i]=0;if(m!=="leak-refund")n.p-=w;}}
  if(e==="abort"&&st===1){n.stage[i]=0;n.p-=w;}
  if(e==="capture"&&st===2&&!c&&s.t+3<=limit){n.capture[i]=3;n.t+=3;}
  if(e==="cancel"&&c){n.capture[i]=0;n.t-=c;if(m==="refund-live")n.p-=w;}
  if(e==="release-total"&&st===2&&!c){n.stage[i]=3;n.t-=w;}
  if(e==="release-persistent"&&st===3){n.stage[i]=0;n.p-=w;}
  return n;
 }
 function explore(m){
  const q=[initial],seen=new Set([key(initial)]);let edges=0,assertions=0,refunds=0;
  const a=x=>{assertions++;if(!x)throw Error("invariant");};
  for(let j=0;j<q.length;j++)for(let i=0;i<3;i++)for(const e of ["preflight","admit","abort","capture","cancel","release-total","release-persistent"]){
   const s=q[j],n=step(s,i,e,m);edges++;
   a(n.p>=0&&n.p<=cap);a(n.t>=0&&n.t<=limit);
   a(n.p===n.stage.reduce((v,x,i)=>v+(x?weights[i]:0),0));
   a(n.t===n.stage.reduce((v,x,i)=>v+(x===2?weights[i]:0),0)+n.capture.reduce((v,x)=>v+x,0));
   a(n.capture.every((x,i)=>!x||n.stage[i]===2));
   if(e==="admit"&&s.stage[i]===1&&s.t+weights[i]>limit){a(n.stage[i]===0&&n.p===s.p-weights[i]&&n.t===s.t);refunds++;}
   if(!seen.has(key(n))){seen.add(key(n));q.push(n);}
  }
  return {states:q.length,edges,assertions,refunds};
 }
 const result=explore(null);let rejected=0;
 for(const m of ["ignore-headroom","oversubscribe","leak-refund","refund-live"]){let failed=false;try{explore(m)}catch(e){failed=true;}if(!failed)throw Error("survived "+m);rejected++;}
 return {...result,rejected};
}
console.log(JSON.stringify(checkHeadroom()));
