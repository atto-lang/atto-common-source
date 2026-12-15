// SOURCE_FREE_REFERENCE_ONLY. Complete sealed inventory; sequential, non-reentrant stages. Each cost includes all transitive work and scratch (including ABI, destruction and failure handling); retained capture/frame backing is separately reserved. Sum worst-case work, max scratch across stages. No route feasibility, timing, or compiler refinement claim.
function wholeUnwind(plan,stackBudget,workBudget){
 const fail=m=>{throw Error(m)},u=x=>Number.isSafeInteger(x)&&x>=0&&x<=0xffffffff;
 const dense=(a,n)=>Array.isArray(a)&&a.length<=n&&Array.from({length:a.length},(_,i)=>Object.hasOwn(a,i)).every(Boolean);
 if(!plan||!u(stackBudget)||!u(workBudget)||!dense(plan.frames,128)||plan.serialNonReentrant!==true||plan.inventoryComplete!==true)fail("shape");
 const cost=c=>{if(!c||!u(c.stack)||!u(c.work)||c.work===0)fail("cost");return c};
 let peak=0,work=0,total=0;const ids=new Set();
 const charge=(s,w)=>{if(s>stackBudget||w>workBudget-work)fail("budget");peak=Math.max(peak,s);work+=w};
 const single=c=>{cost(c);charge(c.stack,c.work)};
 single(plan.search);
 for(const f of plan.frames){
  if(!f||!dense(f.records,1024)||f.records.length>1024-total)fail("inventory");
  total+=f.records.length;
  for(const r of f.records){
   if(!r||!u(r.id)||ids.has(r.id)||r.verified!==true)fail("record");
   ids.add(r.id);const run=cost(r.invokeAndDispose),skip=cost(r.skipAndDispose);
   charge(Math.max(run.stack,skip.stack),Math.max(run.work,skip.work));
  }
  single(f.retire);
 }
 single(plan.publish);
 return {stack:peak,work,records:total};
}

function testWhole(){
 const ok=(x,m)=>{if(!x)throw Error(m)},c=(stack,work)=>({stack,work}),r=(id,a,b)=>({id,verified:true,invokeAndDispose:a,skipAndDispose:b});
 const plan=frames=>({serialNonReentrant:true,inventoryComplete:true,search:c(2,3),publish:c(1,2),frames});
 let comparisons=0,denials=0,routes=0;
 const no=(p,s,w,m)=>{try{wholeUnwind(p,s,w)}catch(e){ok(e.message===m,"expected "+m+" got "+e.message);denials++;return}throw Error("unexpected acceptance")};
 for(let count=0;count<=4;count++)for(let mask=0;mask<(1<<count);mask++)for(let split=0;split<=count;split++){
   const records=Array.from({length:count},(_,i)=>r(i,c(2+i,mask&(1<<i)?2:6),c(6-i,mask&(1<<i)?5:1)));
   const p=plan([{retire:c(1,2),records:records.slice(0,split)},{retire:c(3,4),records:records.slice(split)}]);
   // Independent enumeration of all invoke/skip combinations.
   let maxS=0,maxW=0;
   for(let choices=0;choices<(1<<count);choices++){
    const stages=[p.search,p.publish,...p.frames.map(f=>f.retire),...records.map((x,i)=>choices&(1<<i)?x.invokeAndDispose:x.skipAndDispose)];
    maxS=Math.max(maxS,...stages.map(x=>x.stack));maxW=Math.max(maxW,stages.reduce((a,b)=>a+b.work,0));routes++;
   }
   const out=wholeUnwind(p,maxS,maxW);ok(out.stack===maxS&&out.work===maxW&&out.records===count,"oracle");comparisons++;
   no(p,maxS-1,maxW,"budget");no(p,maxS,maxW-1,"budget");
 }
 const one=plan([{retire:c(1,1),records:[r(0,c(1,2),c(1,3))]}]);
 no({...one,serialNonReentrant:false},100,100,"shape");
 no({...one,inventoryComplete:false},100,100,"shape");
 no(plan([{retire:c(1,1),records:[r(0,c(1,1),c(1,1)),r(0,c(1,1),c(1,1))]}]),100,100,"record");
 no(plan([{retire:c(1,1),records:[r(0,c(1,1),c(1,0))]}]),100,100,"cost");
 no(plan([{retire:c(1,1),records:new Array(1025)}]),100,100,"inventory");
 no({...one,search:c(1,0xffffffff)},0xffffffff,0xffffffff,"budget");
 const boundary={...plan([]),search:c(0xffffffff,0xfffffffe),publish:c(1,1)};
 ok(wholeUnwind(boundary,0xffffffff,0xffffffff).work===0xffffffff,"boundary");
 return {comparisons,routes,denials};
}
console.log(JSON.stringify(testWhole()));
