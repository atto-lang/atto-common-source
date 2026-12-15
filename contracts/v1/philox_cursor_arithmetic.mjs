// Host-only cursor arithmetic checks, no Atto runtime qualification.
function verifyCursor() {
  // Exact C-reference cursor convention: final block/lane retained with exhausted=true.
  const step=(s,M)=>{if(s.lo<0n||s.lo>M||s.hi<0n||s.hi>M||s.lane<0||s.lane>3||s.exhausted)return null;
    if(s.lane<3)return {...s,lane:s.lane+1};
    if(s.lo===M&&s.hi===M)return {...s,exhausted:true};
    return {...s,lo:s.lo===M?0n:s.lo+1n,hi:s.lo===M?s.hi+1n:s.hi,lane:0};
  };
  const index=(s,M)=>4n*(s.hi*(M+1n)+s.lo)+BigInt(s.lane)+(s.exhausted?1n:0n);
  let exhaustive=0,boundary=0,invalid=0;
  for(const M of [1n,3n,7n,15n,31n])for(let hi=0n;hi<=M;hi++)for(let lo=0n;lo<=M;lo++)for(let lane=0;lane<4;lane++){
    const s={hi,lo,lane,exhausted:false},n=step(s,M);
    if(!n||index(n,M)!==index(s,M)+1n||n.hi>M||n.lo>M||n.exhausted!==(hi===M&&lo===M&&lane===3))throw Error("transition");
    if(n.exhausted&&step(n,M)!==null)throw Error("exhaustion");exhaustive++;
  }
  const M=4294967295n, bounds=[0n,1n,65535n,65536n,2147483647n,2147483648n,M-1n,M];
  for(const hi of bounds)for(const lo of bounds)for(let lane=0;lane<4;lane++){
    const s={hi,lo,lane,exhausted:false},n=step(s,M);if(!n||index(n,M)!==index(s,M)+1n)throw Error("full width");boundary++;
  }
  for(const s of [{hi:-1n,lo:0n,lane:0,exhausted:false},{hi:0n,lo:M+1n,lane:0,exhausted:false},{hi:0n,lo:0n,lane:-1,exhausted:false},{hi:0n,lo:0n,lane:4,exhausted:false},{hi:M,lo:M,lane:3,exhausted:true}]){
    if(step(s,M)!==null)throw Error("invalid");invalid++;
  }
  return {scope:"HOST_ONLY_CURSOR_ARITHMETIC",exhaustive,boundary,invalid};
}
console.log(JSON.stringify(verifyCursor()));
