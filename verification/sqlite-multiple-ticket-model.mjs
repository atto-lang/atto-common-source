function model(){
 const init={now:0,c:0,d:0,next:1,w:[null,null]},key=JSON.stringify;
 function step(s,e,i,m){let n=JSON.parse(key(s)),w=n.w[i];if(e==="time"&&n.now<3){n.now++;for(const t of n.w)if(t&&t.state===0&&n.now>=t.end)t.state=2;}
 if(e==="write"&&n.c<2)n.c++;
 if(e==="request"&&!w&&n.next<=3&&n.now<3)n.w[i]={id:n.next++,cut:n.c,end:n.now+1,state:n.d>=n.c?1:0};
 if(e==="publish"&&n.d<n.c){n.d++;for(const t of n.w)if(t&&(t.state===0||m==="rewrite")&&(n.d>=t.cut||m==="early"))t.state=1;}
 if(e==="cancel"&&w&&w.state===0){w.state=3;if(m==="cross-cancel"&&n.w[1-i]?.state===0)n.w[1-i].state=3;}
 if(e==="release"&&w&&(w.state!==0||m==="drop-pending"))n.w[i]=null;
 return n;}
 function explore(m){let q=[init],seen=new Set([key(init)]),edges=0,assertions=0;const a=x=>{assertions++;if(!x)throw Error("invariant");};
 for(let j=0;j<q.length;j++)for(let i=0;i<2;i++)for(const e of ["time","write","request","publish","cancel","release"]){let s=q[j],n=step(s,e,i,m);edges++;a(n.d<=n.c&&n.d>=s.d&&n.c>=s.c);a(!n.w[0]||!n.w[1]||n.w[0].id!==n.w[1].id);for(let k=0;k<2;k++){let w=n.w[k],old=s.w[k];a(!w||w.state!==1||w.cut<=n.d);a(!w||w.state!==0||n.now<w.end);if(old&&w&&old.id===w.id){a(old.cut===w.cut&&old.end===w.end);if(old.state!==0)a(old.state===w.state);}if(e==="cancel"&&k!==i)a(key(w)===key(old));if(e==="release"&&old?.state===0)a(key(w)===key(old));}if(!seen.has(key(n))){seen.add(key(n));q.push(n);}}
 return {states:q.length,edges,assertions};}
 let r=explore(null),rejected=0;for(const m of ["rewrite","early","cross-cancel","drop-pending"]){let fail=false;try{explore(m)}catch(e){fail=true;}if(!fail)throw Error("survived "+m);rejected++;}return {...r,rejected};}
console.log(JSON.stringify(model()));
