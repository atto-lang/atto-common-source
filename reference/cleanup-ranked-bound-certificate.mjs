// SOURCE_FREE_REFERENCE_ONLY: validate independently provided ranked exact-bound certificates.
// Facts are trusted inputs from a separately verified backend. No compiler or physical-stack proof.
function verifyCleanupCertificate(graph,roots,budget,cert){
 const fail=m=>{throw Error(m)};
 const u=x=>Number.isSafeInteger(x)&&x>=0&&x<=0xffffffff;
 if(!u(budget)||!Array.isArray(graph)||graph.length<1||graph.length>256||!Array.isArray(roots)||!roots.length||roots.length>256||!Array.isArray(cert)||!cert.length||cert.length>graph.length)fail("shape");
 const ix=x=>Number.isInteger(x)&&x>=0&&x<graph.length;
 if(roots.some(x=>!ix(x))||new Set(roots).size!==roots.length)fail("roots");
 const table=new Map();
 for(const c of cert){
   if(!c||!ix(c.id)||!Number.isInteger(c.rank)||c.rank<0||c.rank>=graph.length||!u(c.bound)||c.bound>budget||table.has(c.id))fail("certificate row");
   table.set(c.id,c);
 }
 const reach=new Set(roots),todo=[...roots];
 for(let j=0;j<todo.length;j++){
   const id=todo[j],g=graph[id],c=table.get(id);
   if(!c)fail("missing reachable row");
   if(!g||!u(g.frame)||!Array.isArray(g.calls)||g.calls.length>256||g.complete!==true||g.noalloc!==true||g.nosuspend!==true||g.nounwind!==true)fail("unproved node");
   if(g.frame>c.bound)fail("underbound");
   let max=0;
   for(const edge of g.calls){
     if(!edge||!ix(edge.to)||!u(edge.overhead))fail("edge");
     const child=table.get(edge.to);
     if(!child)fail("missing reachable row");
     if(child.rank>=c.rank)fail("rank");
     const available=c.bound-g.frame;
     if(edge.overhead>available||child.bound>available-edge.overhead)fail("underbound");
     max=Math.max(max,edge.overhead+child.bound);
     if(!reach.has(edge.to)){reach.add(edge.to);todo.push(edge.to);}
   }
   if(g.frame+max!==c.bound)fail("noncanonical bound");
 }
 if(reach.size!==table.size)fail("extraneous row");
 return {peak:Math.max(...roots.map(x=>table.get(x).bound)),reachable:reach.size};
}

function testCleanupCertificate(){
 const n=(frame,calls=[])=>({frame,calls,complete:true,noalloc:true,nosuspend:true,nounwind:true});
 const assert=(x,m)=>{if(!x)throw Error(m)};
 let accepted=0,denied=0;
 const yes=(g,r,b,c,w)=>{assert(verifyCleanupCertificate(g,r,b,c).peak===w,"peak");accepted++};
 const no=(g,r,b,c,m)=>{try{verifyCleanupCertificate(g,r,b,c)}catch(e){assert(e.message===m,"expected "+m+" got "+e.message);denied++;return}throw Error("accepted "+m)};
 // Exhaustive acyclic forward-edge graphs, independent longest-path values.
 for(let mask=0;mask<64;mask++)for(let w=0;w<16;w++)for(let e=0;e<2;e++){
   const g=Array.from({length:4},(_,i)=>n(1+((w>>i)&1)));
   let k=0;for(let i=0;i<4;i++)for(let j=i+1;j<4;j++,k++)if(mask&(1<<k))g[i].calls.push({to:j,overhead:e*(i+j)});
   const walk=(i)=>g[i].frame+Math.max(0,...g[i].calls.map(c=>c.overhead+walk(c.to)));
   const c=g.map((_,i)=>({id:i,rank:3-i,bound:walk(i)}));
   const peak=Math.max(...c.map(x=>x.bound));
   yes(g,[0,1,2,3],peak,c,peak);
   for(let i=0;i<4;i++){
     const m=c.map(x=>({...x}));m[i].bound--;
     // Parent might observe underbound before mutated node itself; either is an explicit reject.
     try{verifyCleanupCertificate(g,[0,1,2,3],peak,m)}catch(err){assert(["underbound","noncanonical bound"].includes(err.message),err.message);denied++;continue}
     throw Error("underbound mutation accepted");
   }
 }
 const g=[n(2,[{to:1,overhead:1}]),n(3),n(1)];
 const c=[{id:0,rank:1,bound:6},{id:1,rank:0,bound:3}];
 yes(g,[0],6,c,6);
 no(g,[0],5,c,"certificate row");
 no(g,[0],6,c.slice(0,1),"missing reachable row");
 no(g,[0],6,[...c,{id:2,rank:0,bound:1}],"extraneous row");
 no(g,[0],6,[...c,c[0]],"certificate row");
 no(g,[0],6,[{...c[0],rank:0},c[1]],"rank");
 no([n(2,[{to:0,overhead:0}])],[0],6,[{id:0,rank:0,bound:2}],"rank");
 no([n(2,[{to:1,overhead:1}]),{...n(3),noalloc:false}],[0],6,c,"unproved node");
 no(g,[0],7,[{...c[0],bound:7},c[1]],"noncanonical bound");
 yes([n(0xffffffff)],[0],0xffffffff,[{id:0,rank:0,bound:0xffffffff}],0xffffffff);
 no([n(0xffffffff,[{to:1,overhead:1}]),n(0)],[0],0xffffffff,[{id:0,rank:1,bound:0xffffffff},{id:1,rank:0,bound:0}],"underbound");
 return {accepted,denied};
}

console.log(JSON.stringify(testCleanupCertificate()));
