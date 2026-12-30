function verifyRestoreAdmission(){
 let arithmetic=0,edges=0,checks=0;
 const max64=(1n<<64n)-1n,maxPages=(1n<<31n)-1n;
 const assert=(p,m)=>{checks++;if(!p)throw Error(m)};
 for(let size=512n;size<=65536n;size*=2n){
   for(const cap of [1n,2n,3n,16n,64n,maxPages]){
    for(const pages of [1n,2n,3n,16n,64n,maxPages]){
     for(const bytes of [0n,1n,size-1n,size,size+1n,pages*size-1n,pages*size,pages*size+1n,max64]){
      const budget=bytes/size<cap?bytes/size:cap;
      assert((pages<=budget)===(pages<=cap&&pages*size<=bytes),"division/multiplication equivalence");
      assert(budget<=maxPages,"safe narrowing to int");
      arithmetic++;
     }
    }
   }
 }
 function explore(mutant){
  const init={live:1,pin:0,phase:0,copy:0,out:0,cap:2};
  const key=JSON.stringify,seen=new Set([key(init)]),queue=[init];let localEdges=0;
  for(let i=0;i<queue.length;i++){
    const s=queue[i];
    const next=[{...s,live:Math.min(3,s.live+1)}];
    if(s.phase===0)next.push({...s,pin:s.live,phase:1});
    if(s.phase===1)next.push(s.pin<=s.cap?{...s,phase:2}:{...s,phase:5});
    if(s.phase===2){
      next.push({...s,copy:mutant==="unpinned-copy"?s.live:s.pin,phase:3});
      next.push({...s,phase:5,copy:0});
      if(mutant==="early-publication")next.push({...s,phase:2,out:s.pin});
    }
    if(s.phase===3){
      if(s.copy===s.pin&&s.copy<=s.cap||mutant==="skip-verification")next.push({...s,phase:4,out:s.copy});
      next.push({...s,phase:5,copy:0});
    }
    if(s.phase===1&&mutant==="skip-verification")next.push({...s,phase:3,copy:s.live});
    for(const t of next){
      localEdges++;
      assert(t.phase===4?t.out===t.pin&&t.out<=t.cap&&t.out===t.copy:t.out===0,"only a verified pinned snapshot may publish");
      assert(t.copy===0||t.copy===t.pin,"copy uses pinned read snapshot");
      if(!seen.has(key(t))){seen.add(key(t));queue.push(t)}
    }
  }
  return {states:seen.size,edges:localEdges};
 }
 const original=explore(null);edges=original.edges;
 let rejected=0;
 for(const mutant of ["unpinned-copy","early-publication","skip-verification"]){
   let failed=false;try{explore(mutant)}catch(e){failed=true}
   if(!failed)throw Error("surviving mutant "+mutant);rejected++;
 }
 return {arithmeticCases:arithmetic,states:original.states,edges,assertionsIncludingMutants:checks,mutantsRejected:rejected};
}
console.log(JSON.stringify(verifyRestoreAdmission()));
