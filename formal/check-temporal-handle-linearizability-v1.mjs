// Bounded invocation/effect/response interleavings; not a native memory-model proof.
const verify = function verify(){
 const scenarios=[["R","D","W"],["R","S","W"],["R","R","D"],["W","W","S"],["R","U","D"],["W","U","S"],["D","A","R"]];
 const perms=(xs)=>xs.length?xs.flatMap((x,i)=>perms(xs.filter((_,j)=>i!==j)).map(t=>[x,...t])):[[]];
 const orders=perms([0,1,2]);
 const initial=ops=>({open:true,phase:"live",gen:1,loans:ops.includes("U")?{seed:ops[0]}:{},drops:0});
 function impl(s,op,id,cache,mut){
   const readers=Object.values(s.loans);
   const can=()=>s.open&&s.phase==="live"&&(op==="R"?readers.every(x=>x==="R"):readers.length===0);
   if(op==="R"||op==="W"){
     if((mut==="split-validation"?cache:can())||(mut==="ignore-exclusive"&&s.open&&s.phase==="live")){
       s.loans[id]=op;return true;
     }return false;
   }
   if(op==="U"){if(!s.loans.seed)return false;delete s.loans.seed;if(s.phase==="drain"&&!Object.keys(s.loans).length){s.phase="free";s.drops++}return true}
   if(op==="D"||op==="S"){
     if(op==="D"&&(!s.open||s.phase!=="live"))return false;
     if(op==="S")s.open=false;
     if(s.phase==="live"){s.phase="drain";if(mut==="early-reclaim"||!readers.length){s.phase="free";s.drops++}}return true;
   }
   if(op==="A"){if(!s.open||s.phase!=="free")return false;s.phase="live";s.gen++;return true}
   throw Error(op);
 }
 // Independent sequential specification: each loan is an owned capability and
 // reclamation is derived from closing and emptiness, not an imperative free.
 function spec(ops,order){
   let accepting=true,alive=true,closing=false,version=1,retired=0;
   const active=new Map(ops.includes("U")?[["seed",ops[0]]]:[]), results=[];
   function settle(){if(alive&&closing&&active.size===0){alive=false;retired++}}
   for(const i of order){const op=ops[i];let ok=false;
     if(op==="R"||op==="W"){ok=accepting&&alive&&!closing&&(active.size===0||(op==="R"&&[...active.values()].every(x=>x==="R")));if(ok)active.set(String(i),op)}
     else if(op==="D"){ok=accepting&&alive&&!closing;if(ok)closing=true}
     else if(op==="S"){accepting=false;closing=true;ok=true}
     else if(op==="U"){ok=active.delete("seed")}
     else if(op==="A"){ok=accepting&&!alive;if(ok){alive=true;closing=false;version++}}
     settle();results[i]=ok;
   }
   return {results,terminal:JSON.stringify([accepting,alive?(closing?"drain":"live"):"free",version,[...active.entries()].sort(),retired])};
 }
 const terminal=s=>JSON.stringify([s.open,s.phase,s.gen,Object.entries(s.loans).sort(),s.drops]);
 let histories=0,linearized=0;const mutants={"split-validation":0,"ignore-exclusive":0,"early-reclaim":0};let witnesses={};
 function check(ops,trace,mut){
   const s=initial(ops),cache=[],res=[],start=[],end=[];
   for(let t=0;t<trace.length;t++){const [i,p]=trace[t],op=ops[i];if(p===0){start[i]=t;cache[i]=s.open&&s.phase==="live"&&(op==="R"?Object.values(s.loans).every(x=>x==="R"):Object.keys(s.loans).length===0)}else if(p===1)res[i]=impl(s,op,String(i),cache[i],mut);else end[i]=t}
   return orders.some(o=>{
     for(let a=0;a<3;a++)for(let b=0;b<3;b++)if(end[a]<start[b]&&o.indexOf(a)>o.indexOf(b))return false;
     const ref=spec(ops,o);return JSON.stringify(ref.results)===JSON.stringify(res)&&ref.terminal===terminal(s);
   });
 }
 function enumerate(ops,trace,pcs){if(trace.length===9){histories++;if(!check(ops,trace,"none"))throw Error("nonlinearizable "+JSON.stringify({ops,trace}));linearized++;for(const m of Object.keys(mutants))if(!check(ops,trace,m)){mutants[m]++;witnesses[m]??={ops,trace}}return}
   for(let i=0;i<3;i++)if(pcs[i]<3){const n=pcs.slice();n[i]++;enumerate(ops,[...trace,[i,pcs[i]]],n)}
 }
 for(const ops of scenarios)enumerate(ops,[],[0,0,0]);
 for(const m of Object.keys(mutants))if(!mutants[m])throw Error("surviving mutant "+m);
 return {scenarios:scenarios.length,histories,linearized,mutants,witnesses};
};
console.log(JSON.stringify(verify()));
