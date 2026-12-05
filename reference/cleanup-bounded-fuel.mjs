// SOURCE_FREE_REFERENCE_ONLY. Strict bounded recursion; trusted backend must prove frame/edge costs, guard and decrement, per-activation local work and call multiplicities, complete targets and effects. Fuel is an authenticated input, not an exhaustion trap. Bounds are per root, not whole unwind. Stack and work units differ.
function boundedCleanup(graph,roots,fuel,stackBudget,workBudget){
 const bad=m=>{throw Error(m)};
 const u=x=>Number.isSafeInteger(x)&&x>=0&&x<=0xffffffff;
 const dense=a=>Array.isArray(a)&&a.length<=64&&Array.from({length:a.length},(_,i)=>Object.hasOwn(a,i)).every(Boolean);
 if(!dense(graph)||!graph.length||graph.length>64||!dense(roots)||!roots.length||roots.length>64||!u(fuel)||fuel>32||!u(stackBudget)||!u(workBudget))bad("shape");
 const idx=i=>Number.isInteger(i)&&i>=0&&i<graph.length;
 if(roots.some(i=>!idx(i))||new Set(roots).size!==roots.length)bad("roots");
 for(const g of graph){
   if(!g||!u(g.rank)||g.rank>=graph.length||!u(g.frame)||!u(g.localWork)||g.localWork===0||!dense(g.calls)||g.calls.length>64||g.complete!==true||g.noalloc!==true||g.nosuspend!==true||g.nounwind!==true||g.boundsProved!==true)bad("node");
   for(const e of g.calls){
     if(!e||!idx(e.to)||!u(e.overhead)||!u(e.maxCalls)||e.maxCalls===0||!u(e.minFuel)||e.minFuel>32||!u(e.decrement)||e.decrement>e.minFuel)bad("edge");
   }
 }
 for(const g of graph)for(const e of g.calls)if(e.decrement===0&&graph[e.to].rank>=g.rank)bad("rank");
 const add=(a,b,limit)=>{if(a>limit||b>limit-a)bad("budget");return a+b};
 const mul=(a,b,limit)=>{if(b&&a>Math.floor(limit/b))bad("budget");return a*b};
 // Discover only states reachable from requested roots. Then evaluate in
 // ascending (fuel, rank), so verification never recurses on the host stack.
 const width=graph.length, size=(fuel+1)*width;
 const key=(i,k)=>k*width+i;
 const seen=new Uint8Array(size),queue=[];
 const mark=(i,k)=>{const id=key(i,k);if(!seen[id]){seen[id]=1;queue.push(id)}};
 for(const i of roots)mark(i,fuel);
 for(let q=0;q<queue.length;q++){
   const id=queue[q],i=id%width,k=Math.floor(id/width);
   for(const e of graph[i].calls)if(k>=e.minFuel)mark(e.to,k-e.decrement);
 }
 const byRank=Array.from({length:width},()=>[]);
 for(let i=0;i<width;i++)byRank[graph[i].rank].push(i);
 const costs=new Array(size);
 for(let k=0;k<=fuel;k++)for(const bucket of byRank)for(const i of bucket){
   const id=key(i,k);if(!seen[id])continue;
   const g=graph[i];let nested=0,work=add(0,g.localWork,workBudget);
   for(const e of g.calls){
     if(k<e.minFuel)continue;
     const c=costs[key(e.to,k-e.decrement)];
     if(!c)bad("rank");
     nested=Math.max(nested,add(e.overhead,c.stack,stackBudget));
     work=add(work,mul(e.maxCalls,c.work,workBudget),workBudget);
   }
   costs[id]={stack:add(g.frame,nested,stackBudget),work};
 }
 // Roots are alternatives or sequential independent handlers; per-root work only.
 let stack=0,work=0;for(const i of roots){const r=costs[key(i,fuel)];stack=Math.max(stack,r.stack);work=Math.max(work,r.work)}
 return {stack,work,states:queue.length};
}

function tests(){
 const assert=(x,m)=>{if(!x)throw Error(m)};
 const n=(rank,frame,localWork,calls=[])=>({rank,frame,localWork,calls,complete:true,noalloc:true,nosuspend:true,nounwind:true,boundsProved:true});
 const e=(to,decrement,minFuel,maxCalls=1,overhead=1)=>({to,decrement,minFuel,maxCalls,overhead});
 let accepted=0,denied=0,comparisons=0;
 const yes=(g,r,k,s,w)=>{const x=boundedCleanup(g,r,k,s,w);assert(x.stack===s&&x.work===w,"oracle mismatch");accepted++};
 const no=(g,r,k,s,w,m)=>{try{boundedCleanup(g,r,k,s,w)}catch(err){assert(err.message===m,"expected "+m+" got "+err.message);denied++;return}throw Error("unexpected admission "+m)};
 // Each of four possible edges: absent, fuel-decreasing, or two-call fuel-decreasing.
 // Include a same-fuel edge only in descending rank direction.
 for(let mask=0;mask<81;mask++)for(let same of [false,true])for(let weights=0;weights<4;weights++){
   let x=mask;const g=[n(1,1+(weights&1),1),n(0,1+((weights>>1)&1),2)];
   for(let i=0;i<2;i++)for(let j=0;j<2;j++){const v=x%3;x=Math.floor(x/3);if(v)g[i].calls.push(e(j,1,1,v));}
   if(same)g[0].calls.push(e(1,0,0,1,2));
   // Independent direct expansion, including repeated children, not memoization.
   const walk=(i,k,base)=>{let peak=base+g[i].frame,work=g[i].localWork;for(const edge of g[i].calls)if(k>=edge.minFuel)for(let t=0;t<edge.maxCalls;t++){const c=walk(edge.to,k-edge.decrement,base+g[i].frame+edge.overhead);peak=Math.max(peak,c.peak);work+=c.work;}return {peak,work}};
   for(let root=0;root<2;root++)for(let k=0;k<=3;k++){const r=walk(root,k,0);comparisons++;yes(g,[root],k,r.peak,r.work);no(g,[root],k,r.peak-1,r.work,"budget");no(g,[root],k,r.peak,r.work-1,"budget");}
 }
 no([n(0,1,1,[e(0,0,0)])],[0],0,10,10,"rank");
 no([n(0,1,1,[e(0,1,0)])],[0],0,10,10,"edge");
 no([{...n(0,1,1),boundsProved:false}],[0],0,10,10,"node");
 no([n(0,1,0)],[0],0,10,10,"node");
 no(new Array(65),[0],0,10,10,"shape");
 no([n(0,1,1,new Array(2))],[0],0,10,10,"node");
 no([n(0,1,0xffffffff,[e(0,1,1,2)])],[0],1,10,0xffffffff,"budget");
 yes([n(0,1,1,[e(0,1,1)])],[0],32,65,33);
 yes([n(0,0xffffffff,0xffffffff)],[0],0,0xffffffff,0xffffffff);
 // Maximum legal depth: 64 local ranks at each of 33 fuel levels.
 const chain=Array.from({length:64},(_,i)=>n(i,1,1,i?[e(i-1,0,0)]:[e(63,1,1)]));
 const deep=boundedCleanup(chain,[63],32,4223,2112);
 assert(deep.stack===4223&&deep.work===2112&&deep.states===2112,"max rank chain");
 accepted++;
 no(chain,[63],32,4222,2112,"budget");no(chain,[63],32,4223,2111,"budget");
 // Unreachable over-budget state must not poison a reachable root.
 const isolated=[n(0,1,1),n(0,0xffffffff,0xffffffff)];
 yes(isolated,[0],32,1,1);no(isolated,[0,1],32,1,1,"budget");
 const roots=[n(0,3,1),n(0,1,4)];
 yes(roots,[0,1],0,3,4);
 return {accepted,denied,comparisons,maxReachableStates:deep.states};
}

console.log(JSON.stringify(tests()));
