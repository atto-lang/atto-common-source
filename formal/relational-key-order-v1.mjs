function verifyKeys(){
 const d=[-(2n**63n),-1n,0n,1n,2n**63n-1n],keys=[];
 for(const p of d)for(const k of d)for(const r of d)keys.push([p,k,r]);
 const less=(a,b)=>a[0]!==b[0]?a[0]<b[0]:a[1]!==b[1]?a[1]<b[1]:a[2]<b[2];
 const eq=(a,b)=>a.every((v,i)=>v===b[i]);
 let pairs=0,triples=0;
 for(let i=0;i<keys.length;i++)for(let j=0;j<keys.length;j++){
  if(less(keys[i],keys[j])!==(i<j)||eq(keys[i],keys[j])!==(i===j))throw Error("tuple rank mismatch");
  pairs++;
  for(let k=0;k<keys.length;k++){if(less(keys[i],keys[j])&&less(keys[j],keys[k])&&!less(keys[i],keys[k]))throw Error("transitivity");triples++;}
 }
 const a=[d[0],0n,0n],b=[d[4],0n,0n];
 if(!less(a,b)||BigInt.asIntN(64,a[0]-b[0])<0n)throw Error("overflow mutant");
 if(!less([0n,0n,0n],[0n,0n,1n]))throw Error("ordinal mutant");
 return {keys:keys.length,pairs,triples,controls:2,evidence:"HOST_MODEL_ONLY"};
}
console.log(JSON.stringify(verifyKeys()));
