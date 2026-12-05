// SOURCE_FREE_MODEL_ONLY: termination of internal steps under a sealed finite work inventory.
// Each quantum is assumed bounded and eventually returns; external waits, scheduling fairness,
// actual compiler refinement and cancellation arrival are outside this model.
function drainRank(mut="none"){
 const assert=(x,m)=>{if(!x)throw Error(m)};
 const seen=new Set(),queue=[];
 // A sealed inventory of at most three frames, three records each, each
 // record at most three quanta. No external wait or reentrant registration.
 for(let a=0;a<=3;a++)for(let b=0;b<=3;b++)for(let c=0;c<=3;c++)queue.push({frames:[a,b,c].map(n=>Array(n).fill(3)),active:0,phase:"select",failure:0});
 const rank=s=>s.frames.reduce((n,f)=>n+1+f.reduce((a,b)=>a+2+b,0),0)+s.active+(s.phase==="run"?1:0);
 let count=0,steps=0,ends=0,faults=0,maxRank=0;
 for(let i=0;i<queue.length;i++){
   const s=queue[i],k=JSON.stringify(s);if(seen.has(k))continue;seen.add(k);count++;maxRank=Math.max(maxRank,rank(s));
   const add=t=>{assert(rank(t)<rank(s),"nondecreasing unwind rank");steps++;queue.push(t)};
   if(s.phase==="run"){
     if(s.active>0){add({...s,active:s.active-1});faults++;add({...s,active:mut==="retry_fault"?s.active:s.active-1,failure:Math.min(3,s.failure+1)});}
     else add({...s,phase:"select"});
   }else if(s.frames.length){
     const top=s.frames.at(-1);
     if(top.length){
       const rest=s.frames.map(f=>[...f]);let n=rest.at(-1).pop();
       if(mut==="reregister")rest.at(-1).push(n);
       add({...s,frames:rest,active:n,phase:"run"});
     }else add({...s,frames:mut==="retain_empty"?s.frames:s.frames.slice(0,-1)});
   }else{assert(rank(s)===0,"terminal nonzero rank");ends++;}
 }
 return {states:count,edges:steps,terminal:ends,faults,maxRank};
}
function tests(){const baseline=drainRank(),mutations={};for(const m of ["retry_fault","retain_empty","reregister"]){try{drainRank(m)}catch(e){mutations[m]=e.message;continue}throw Error("undetected "+m)}return {baseline,mutations};}
console.log(JSON.stringify(tests()));
