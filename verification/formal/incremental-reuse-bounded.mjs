// Bounded reference model. Structural values are exact, not digests.
function checkReuse(){
 const N=4;
 const pairs=[];for(let i=0;i<N;i++)for(let j=0;j<i;j++)pairs.push([i,j]);
 const graphs=Array.from({length:1<<pairs.length},(_,mask)=>Array.from({length:N},(_,i)=>pairs.filter(([a,b],k)=>a===i&&(mask&(1<<k))).map(([,b])=>b)));
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 function clean(g,values){let r=[];for(let i=0;i<N;i++)r.push([i,values[i],g[i].map(j=>r[j])]);return r}
 function incremental(oldG,newG,oldV,newV,mutant){
   const old=clean(oldG,oldV),dirty=new Set();
   for(let i=0;i<N;i++)if(oldV[i]!==newV[i]||(mutant!=="ignoreGraph"&&!eq(oldG[i],newG[i])))dirty.add(i);
   const seed=new Set(dirty);
   if(mutant!=="ignoreTransitive"){
    for(let i=0;i<N;i++)if(newG[i].some(j=>dirty.has(j)))dirty.add(i);
   }else for(let i=0;i<N;i++)if(newG[i].some(j=>seed.has(j)))dirty.add(i);
   const next=[];
   for(let i=0;i<N;i++)next.push(dirty.has(i)?[i,newV[i],newG[i].map(j=>next[j])]:old[i]);
   return {next,dirty};
 }
 const result={graphPairs:0,revisions:0,nodeComparisons:0,reused:0,rebuilt:0};
 const mutants={ignoreGraph:null,ignoreTransitive:null};
 for(let a=0;a<graphs.length;a++)for(let b=0;b<graphs.length;b++){
   result.graphPairs++;
   for(let oldBits=0;oldBits<16;oldBits++)for(let edit=0;edit<16;edit++){
     const oldV=Array.from({length:N},(_,i)=>(oldBits>>i)&1);
     const newV=oldV.map((v,i)=>v^((edit>>i)&1));
     const want=clean(graphs[b],newV),got=incremental(graphs[a],graphs[b],oldV,newV,null);
     for(let i=0;i<N;i++){
       if(!eq(want[i],got.next[i]))throw Error('incremental/clean mismatch '+JSON.stringify({a,b,oldBits,edit,i}));
       result.nodeComparisons++;
       if(got.dirty.has(i))result.rebuilt++;else result.reused++;
     }
     result.revisions++;
     for(const m of Object.keys(mutants))if(mutants[m]===null){
       const bad=incremental(graphs[a],graphs[b],oldV,newV,m);
       const i=want.findIndex((v,j)=>!eq(v,bad.next[j]));
       if(i!==-1)mutants[m]={a,b,oldBits,edit,node:i};
     }
   }
 }
 if(Object.values(mutants).some(v=>v===null))throw Error('mutation survived');
 return {scope:"four-node topologically ordered DAGs; abstract exact values and complete direct-edge information",...result,mutants};
}
const result=checkReuse();
const expected={"scope":"four-node topologically ordered DAGs; abstract exact values and complete direct-edge information","graphPairs":4096,"revisions":1048576,"nodeComparisons":4194304,"reused":796208,"rebuilt":3398096,"mutants":{"ignoreGraph":{"a":0,"b":1,"oldBits":0,"edit":0,"node":1},"ignoreTransitive":{"a":5,"b":5,"oldBits":0,"edit":1,"node":2}}};
if(JSON.stringify(result)!==JSON.stringify(expected))throw Error('coverage or mutation drift');
console.log(JSON.stringify(result));
