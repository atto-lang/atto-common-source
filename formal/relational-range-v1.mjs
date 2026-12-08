// Host model for inclusive signed ranges; not compiled Atto.
function testRanges(){
 const values=[-(2n**63n),-(2n**63n)+1n,-2n,-1n,0n,1n,2n,2n**63n-2n,2n**63n-1n];
 const lower=(a,b)=>a>b?a:b,upper=(a,b)=>a<b?a:b;
 const contains=(a,b,x)=>a<=x&&x<=b;
 let cases=0,intervals=0,controls=0;
 for(const a of values)for(const b of values)for(const c of values)for(const d of values){
  const lo=lower(a,c),hi=upper(b,d);
  const expected=a<=b&&c<=d&&a<=d&&c<=b;
  if((lo<=hi)!==expected)throw Error("intersection admission");
  intervals++;
  for(const x of values){
   if(contains(lo,hi,x)!==(contains(a,b,x)&&contains(c,d,x)))throw Error("predicate rewrite");
   cases++;
  }
 }
 const lo=values[0],hi=values.at(-1);
 if(!contains(lo,hi,lo)||!contains(lo,hi,hi))throw Error("extrema");controls++;
 if(contains(1n,0n,0n))throw Error("empty");controls++;
 const mutant=(a,b,c,d,x)=>contains(upper(a,c),lower(b,d),x);
 if(!mutant(0n,0n,2n,2n,1n)||contains(lower(0n,2n),upper(0n,2n),1n))throw Error("union mutant");controls++;
 return {intervals,cases,controls,evidence:"HOST_MODEL_ONLY"};
}
console.log(JSON.stringify(testRanges()));
