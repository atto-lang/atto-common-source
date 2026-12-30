// Bounded CFG check-elision reference; not a compiler or native-memory proof.
function verify(){
 const ops=["read","write","acquireR","acquireW","release","unknown","suspend","stop","pure"];
 const need=op=>op==="read"?1:op==="write"?2:0;
 function transfer(m,op,mut){
   if(op==="acquireR")return mut==="upgrade-read"?3:1;
   if(op==="acquireW")return 3;
   if(op==="release")return mut==="keep-release"?m:0;
   if(op==="unknown"||op==="suspend")return mut==="keep-unknown"?m:0;
   if(op==="read")return m|1;
   if(op==="write")return 3;
   return m;
 }
 function solve(graph,labels,mut){
   const n=labels.length,reachable=new Set([0]),todo=[0];
   while(todo.length){for(const v of graph[todo.pop()])if(!reachable.has(v)){reachable.add(v);todo.push(v)}}
   const ins=Array(n).fill(3);ins[0]=0;
   let changed=true,iterations=0;
   while(changed){
     if(++iterations>n*4+2)throw Error("nonconvergence");
     changed=false;
     for(const v of reachable){
       let f=v===0?0:3,seen=v===0;
       for(const p of reachable)if(graph[p].includes(v)){
         const t=transfer(ins[p],labels[p],mut);
         if(mut==="union-join")f=seen?f|t:t;
         else f&=t;
         seen=true;
       }
       if(v===0)f=0;
       if(f!==ins[v]){ins[v]=f;changed=true}
     }
   }
   return ins;
 }
 function concrete(s,op){
   if(op==="read")return s.loan?[s]:[];
   if(op==="write")return s.loan===2?[s]:[];
   if(op==="acquireR"||op==="acquireW")return s.open&&!s.loan?[{open:s.open,loan:op==="acquireR"?1:2}]:[];
   if(op==="release")return [{open:s.open,loan:0}];
   if(op==="unknown"||op==="suspend")return [s,{open:s.open,loan:0},{open:false,loan:0}];
   if(op==="stop")return [{open:false,loan:s.loan}];
   return [s];
 }
 const variants=["union-join","keep-release","keep-unknown","upgrade-read"];
 const mutants=Object.fromEntries(variants.map(m=>[m,0])),witnesses={};
 let graphs=0,states=0,checks=0,elided=0,retained=0,loopGraphs=0;
 function evaluate(graph,labels){
   graphs++;if(graph.some((xs,i)=>xs.some(v=>v<=i)))loopGraphs++;
   const all=Object.fromEntries(["none",...variants].map(m=>[m,solve(graph,labels,m)]));
   const q=[{v:0,open:true,loan:0},{v:0,open:true,loan:1},{v:0,open:true,loan:2}],seen=new Set(q.map(JSON.stringify));
   for(let i=0;i<q.length;i++){
     const s=q[i],op=labels[s.v],n=need(op);states++;
     const safe=op==="read"?s.loan!==0:op==="write"?s.loan===2:true;
     if(n){checks++;const omit=!!(all.none[s.v]&n);if(omit){elided++;if(!safe)throw Error("unsafe elimination "+JSON.stringify({graph,labels,s}))}else retained++;
       for(const m of variants)if((all[m][s.v]&n)&&!safe){mutants[m]++;witnesses[m]??={graph,labels,state:s}}
     }
     for(const next of concrete(s,op))for(const v of graph[s.v]){
       const x={v,open:next.open,loan:next.loan},k=JSON.stringify(x);
       if(!seen.has(k)){seen.add(k);q.push(x)}
     }
   }
 }
 for(let bits=0;bits<512;bits++){
   const graph=Array.from({length:3},(_,i)=>Array.from({length:3},(_,j)=>j).filter(j=>bits&(1<<(3*i+j))));
   for(const a of ops)for(const b of ops)for(const c of ops)evaluate(graph,[a,b,c]);
 }
 if(!elided||!retained||!loopGraphs||variants.some(m=>!mutants[m]))throw Error("coverage missing "+JSON.stringify(mutants));
 return {graphs,loopGraphs,states,checks,elided,retained,mutants,witnesses};
}
console.log(JSON.stringify(verify()));
