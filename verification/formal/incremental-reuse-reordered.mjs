// Exhaustive three-node labelled DAG revision model; structural equality, not hashes.
// Old-order dirty propagation is also checked: changed edge owners are already seeded.
// Rebuilding in old order is invalid when dependencies change.
function verifyReorderedDags(){
  function dag(n,mask){
    const g=Array.from({length:n},()=>[]);let bit=0;
    for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(i!==j){if(mask&(1<<bit))g[i].push(j);bit++}
    const order=[],done=new Set();
    while(order.length<n){let i=g.findIndex((deps,k)=>!done.has(k)&&deps.every(d=>done.has(d)));if(i<0)return null;done.add(i);order.push(i)}
    return {g,order};
  }
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const clean=(d,v)=>{const r=[];for(const i of d.order)r[i]=[i,v[i],d.g[i].map(j=>r[j])];return r};
  function incremental(a,b,v,w,old,mode){
    const dirty=new Set();for(let i=0;i<v.length;i++)if(v[i]!==w[i]||!eq(a.g[i],b.g[i]))dirty.add(i);
    for(const i of mode==="old-propagate"?a.order:b.order)if(b.g[i].some(j=>dirty.has(j)))dirty.add(i);
    const r=[];for(const i of mode==="old-rebuild"?a.order:b.order)r[i]=dirty.has(i)?[i,w[i],b.g[i].map(j=>r[j])]:old[i];return r;
  }
  const stats={graphs:0,pairs:0,reorderedPairs:0,revisions:0,comparisons:0,oldPropagationComparisons:0,oldRebuildMutant:null};
  const n=3,graphs=[];
  for(let m=0;m<(1<<(n*(n-1)));m++){const d=dag(n,m);if(d)graphs.push({...d,mask:m})}
  stats.graphs=graphs.length;
  for(const a of graphs)for(const b of graphs){
    stats.pairs++;if(!eq(a.order,b.order))stats.reorderedPairs++;
    for(let oldBits=0;oldBits<(1<<n);oldBits++){
      const v=Array.from({length:n},(_,i)=>(oldBits>>i)&1),old=clean(a,v);
      for(let newBits=0;newBits<(1<<n);newBits++){
        const w=Array.from({length:n},(_,i)=>(newBits>>i)&1),want=clean(b,w),got=incremental(a,b,v,w,old,"normal"),alt=incremental(a,b,v,w,old,"old-propagate");
        stats.revisions++;
        for(let i=0;i<n;i++){stats.comparisons++;if(!eq(want[i],got[i]))throw Error("reordered DAG mismatch");stats.oldPropagationComparisons++;if(!eq(want[i],alt[i]))throw Error("old propagation mismatch")}
        if(stats.oldRebuildMutant===null){
          const bad=incremental(a,b,v,w,old,"old-rebuild"),i=want.findIndex((x,j)=>!eq(x,bad[j]));
          if(i!==-1)stats.oldRebuildMutant={oldGraph:a.mask,newGraph:b.mask,oldBits,newBits,node:i};
        }
      }
    }
  }
  if(stats.graphs!==25||stats.pairs!==625||stats.revisions!==40000||stats.comparisons!==120000||!stats.oldRebuildMutant)throw Error("coverage or mutation failure "+JSON.stringify(stats));
  return stats;
}
const result=verifyReorderedDags();
const expected={"graphs":25,"pairs":625,"reorderedPairs":500,"revisions":40000,"comparisons":120000,"oldPropagationComparisons":120000,"oldRebuildMutant":{"oldGraph":0,"newGraph":1,"oldBits":0,"newBits":0,"node":0}};
if(JSON.stringify(result)!==JSON.stringify(expected))throw Error('coverage drift');
console.log(JSON.stringify(result));
