// SOURCE_FREE_REFERENCE_ONLY. Checked acyclic direct-call graph; all target/effect/frame facts must be established independently by a backend.
// Frame cost includes local stack and any intrinsic scratch; edge overhead includes calling convention. Sequential siblings use max, not sum.
// Recursion is rejected even when a backend might prove a depth bound. No physical stack or compiler refinement claim.
function cleanupBound(graph, roots, budget){
  const fail=why=>{throw Error(why)};
  const uint=x=>Number.isSafeInteger(x)&&x>=0&&x<=0xffffffff;
  if(!uint(budget)||!Array.isArray(graph)||graph.length>256||!Array.isArray(roots)||roots.length===0||roots.length>256)fail("shape");
  const n=graph.length, nodes=graph;
  const ix=x=>Number.isInteger(x)&&x>=0&&x<n;
  if(roots.some(x=>!ix(x))||new Set(roots).size!==roots.length)fail("roots");
  for(const g of nodes){
    if(!g||!uint(g.frame)||!Array.isArray(g.calls)||g.calls.length>256||typeof g.complete!=="boolean"||typeof g.noalloc!=="boolean"||typeof g.nosuspend!=="boolean"||typeof g.nounwind!=="boolean")fail("node");
    for(const e of g.calls)if(!e||!ix(e.to)||!uint(e.overhead))fail("edge");
  }
  const color=new Uint8Array(n), cost=new Array(n).fill(0);
  function add(a,b){if(a>budget||b>budget-a)fail("budget");return a+b;}
  function visit(i){
    if(color[i]===1)fail("cycle");
    if(color[i]===2)return cost[i];
    color[i]=1;const g=nodes[i];
    if(!g.complete||!g.noalloc||!g.nosuspend||!g.nounwind)fail("unproved effect or target");
    let child=0;
    for(const e of g.calls)child=Math.max(child,add(e.overhead,visit(e.to)));
    cost[i]=add(g.frame,child);color[i]=2;return cost[i];
  }
  let peak=0;for(const i of roots)peak=Math.max(peak,visit(i));
  return {peak,reachable:Array.from(color).filter(x=>x===2).length};
}

function testCleanupBound(){
 const assert=(x,m)=>{if(!x)throw Error(m)};
 const node=(frame,calls=[])=>({frame,calls,complete:true,noalloc:true,nosuspend:true,nounwind:true});
 let accepted=0,denied=0,compared=0;
 const yes=(g,r,b,w)=>{assert(cleanupBound(g,r,b).peak===w,"peak mismatch");accepted++};
 const no=(g,r,b,why)=>{try{cleanupBound(g,r,b)}catch(e){assert(e.message===why,`expected ${why}, got ${e.message}`);denied++;return}throw Error("unexpected admission "+why)};
 // All 512 directed three-node graphs, eight frame-weight combinations,
 // two edge-overhead profiles, three roots. Enumerate simple paths independently.
 for(let mask=0;mask<512;mask++)for(let weights=0;weights<8;weights++)for(let profile=0;profile<2;profile++){
   const g=Array.from({length:3},(_,i)=>node(1+((weights>>i)&1),Array.from({length:3},(_,j)=>({to:j,overhead:profile?i+j:0})).filter(e=>mask&(1<<(3*i+e.to)))));
   for(let root=0;root<3;root++){
     let cycle=false,maximum=0;
     const walk=(i,path,total)=>{if(path.includes(i)){cycle=true;return;}total+=g[i].frame;maximum=Math.max(maximum,total);for(const e of g[i].calls)walk(e.to,[...path,i],total+e.overhead)};
     walk(root,[],0);compared++;
     if(cycle)no(g,[root],0xffffffff,"cycle");
     else {yes(g,[root],maximum,maximum);no(g,[root],maximum-1,"budget");}
   }
 }
 yes([node(5,[{to:1,overhead:2},{to:2,overhead:1}]),node(3),node(4)],[0],10,10);
 yes([node(0xffffffff)],[0],0xffffffff,0xffffffff);
 no([node(0xffffffff,[{to:1,overhead:1}]),node(0)],[0],0xffffffff,"budget");
 for(const flag of ["complete","noalloc","nosuspend","nounwind"])no([node(1,[{to:1,overhead:0}]),{...node(1),[flag]:false}],[0],4,"unproved effect or target");
 no([node(1,[{to:2,overhead:0}])],[0],4,"edge");
 no([node(1)],[0,0],4,"roots");
 yes([node(1),node(2,[{to:1,overhead:0}])],[0],1,1);
 yes([node(2),node(5)],[0,1],5,5);
 return {compared,accepted,denied};
}

console.log(JSON.stringify(testCleanupBound()));
