// Bounded reference simulation, not a production compiler certificate.
function run(){
 const ops=["acqR","acqW","release","invoke","cancel","read","write","finish"];
 const kinds={acqR:["ok","fail"],acqW:["ok","fail"],release:["ok","fail"],invoke:["ok","unwind"],cancel:["cancel"],read:["ok","fail"],write:["ok","fail"],finish:[]};
 // One authenticated affine, one-shot identity; issued and active are distinct.
 // Rights 0,1,2. Phase running or cleanup. Facts are possible obligations plus
 // must rights, represented as disjunctive finite states for precision.
 function abstract(s,op,edge,mut){
  let [issued,active,rights,closing]=s;
  if(op==="acqR"||op==="acqW"){
   if(edge==="ok"){
    if(issued||closing)return null;
    return [1,1,op==="acqR"?1:2,closing];
   }
   if(mut==="failed-acquire-authority")return [issued,active,op==="acqR"?1:2,closing];
  }
  if(op==="release"){
   if(edge==="ok"){if(!active)return null;return [issued,0,0,closing]}
   if(mut==="failed-release-forget")return [issued,0,0,closing];
  }
  if(edge==="unwind"||edge==="cancel")return [issued,active,mut==="exception-authority"?rights:0,1];
  if(op==="read"||op==="write"){
   // A normal guard may prove rights, but may not create an obligation.
   if(edge==="ok"&&!active)return null;
   if(edge==="ok")return [issued,active,Math.max(rights,op==="write"?2:1),closing];
  }
  return s;
 }
 // Concrete state has actual token mode, obligations and exception phase.
 // Unwind/cancel may revoke access authority without discharging cleanup.
 function concrete(s,op,e){
  const {ever,loan,mode,closing}=s;
  if(op==="acqR"||op==="acqW"){
   if(e==="ok")return !ever&&!closing?[{ever:true,loan:true,mode:op==="acqR"?1:2,closing}]:[];
   return [s];
  }
  if(op==="release"&&e==="ok")return loan?[{ever,loan:false,mode:0,closing}]:[];
  if(e==="unwind"||e==="cancel")return [{ever,loan,mode,closing:true},{ever,loan,mode:0,closing:true}];
  if(op==="read"||op==="write"){
   if(e==="ok")return loan&&mode>=(op==="write"?2:1)?[s]:[];
   return loan&&mode>=(op==="write"?2:1)?[]:[s];
  }
  return [s];
 }
 const variants=["failed-acquire-authority","failed-release-forget","exception-authority"],mutants=Object.fromEntries(variants.map(x=>[x,0])),witnesses={};
 let graphs=0,concreteStates=0,accessChecks=0,omitted=0,retained=0,exitChecks=0,safeExit=0,unsafeExit=0;
 const key=s=>s.join(",");
 function analyze(g,mut){
  const sets=g.map(()=>new Map()),q=[[0,[0,0,0,0]]];
  for(let i=0;i<q.length;i++){
   const [v,s]=q[i],k=key(s);
   if(sets[v].has(k))continue;sets[v].set(k,s);
   for(const [e,t] of g[v].edges){const b=abstract(s,g[v].op,e,mut);if(b)q.push([t,b])}
  }
  return sets.map(m=>[...m.values()]);
 }
 function evaluate(g){
  graphs++;
  const facts=Object.fromEntries(["correct",...variants].map(m=>[m,analyze(g,m)]));
  const mayOmit=(m,v,r)=>facts[m][v].length>0&&facts[m][v].every(s=>s[2]>=r);
  const exitOK=(m,v)=>facts[m][v].length>0&&facts[m][v].every(s=>!s[1]);
  const q=[[0,{ever:false,loan:false,mode:0,closing:false}]],seen=new Set();
  for(let i=0;i<q.length;i++){
   const [v,s]=q[i],k=[v,+s.ever,+s.loan,s.mode,+s.closing].join(",");
   if(seen.has(k))continue;seen.add(k);concreteStates++;
   if(!facts.correct[v].some(a=>a[0]===+s.ever&&a[1]===+s.loan&&a[2]<=s.mode&&a[3]===+s.closing))throw Error("simulation "+JSON.stringify({g,v,s}));
   const op=g[v].op,r=op==="read"?1:op==="write"?2:0;
   if(r){accessChecks++;const safe=s.loan&&s.mode>=r;
    if(mayOmit("correct",v,r)){omitted++;if(!safe)throw Error("unsafe omission")}else retained++;
    for(const m of variants)if(mayOmit(m,v,r)&&!safe){mutants[m]++;witnesses[m]??={g,v,s,kind:"access"}}
   }
   if(op==="finish"){
    exitChecks++;if(exitOK("correct",v)){safeExit++;if(s.loan)throw Error("unsafe exit")}else unsafeExit++;
    for(const m of variants)if(exitOK(m,v)&&s.loan){mutants[m]++;witnesses[m]??={g,v,s,kind:"exit"}}
   }
   for(const [e,t] of g[v].edges)for(const b of concrete(s,op,e))q.push([t,b]);
  }
 }
 // Each label's outgoing outcomes independently choose one of three nodes.
 function targets(n){return n===0?[[]]:targets(n-1).flatMap(a=>[0,1,2].map(i=>[...a,i]))}
 const inventory=ops.flatMap(op=>targets(kinds[op].length).map(ts=>({op,edges:kinds[op].map((e,i)=>[e,ts[i]])})));
 for(const a of inventory)for(const b of inventory)for(const c of inventory)evaluate([a,b,c]);
 if(!omitted||!retained||!safeExit||!unsafeExit||variants.some(m=>!mutants[m]))throw Error("coverage "+JSON.stringify({mutants,omitted,retained,safeExit,unsafeExit}));
 return {graphs,concreteStates,accessChecks,omitted,retained,exitChecks,safeExit,unsafeExit,mutants,witnesses};
}
console.log(JSON.stringify(run()));
