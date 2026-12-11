// Bounded host model, not compiled Atto guest execution.
function modelCheck(){
  let states=0, transitions=0, boundaries=0, controls=0;
  function require(ok,msg){if(!ok)throw Error(msg);}
  const valid=(n,i)=>n>=0n&&i>=0n&&i<n;
  const advance=(s,v,n)=>s>=0n&&v>=s&&v<n;
  for(let n=0;n<=12;n++){
    for(let bits=0;bits<2**n;bits++){
      const flags=Array.from({length:n},(_,i)=>(bits>>i)&1);
      let visited=0n, selected=0n;states++;
      for(const f of flags){
        require(advance(selected,visited,BigInt(n)),"admission");
        selected+=BigInt(f);visited++;transitions++;
        require(0n<=selected&&selected<=visited&&visited<=BigInt(n),"invariant");
      }
      require(selected===BigInt(flags.filter(x=>x===1).length),"count equivalence");
      for(let i=-1;i<=n;i++)require(valid(BigInt(n),BigInt(i))===(i>=0&&i<n),"bounds");
    }
  }
  const max=2n**63n-1n;
  for(const n of [-1n,0n,1n,max-1n,max])for(const v of [-1n,0n,1n,max-1n,max])for(const s of [-1n,0n,1n,max-1n,max]){
    if(advance(s,v,n))for(const f of [0n,1n])require(s+f<=v+1n&&v+1n<=n&&v+1n<=max,"overflow");
    boundaries++;
  }
  require(!valid(3n,3n),"off-by-one control");controls++;
  require(!advance(2n,1n,3n),"count corruption control");controls++;
  require(!advance(max,max,max),"overflow control");controls++;
  return {states,transitions,boundaries,controls,evidence:"BOUNDED_HOST_MODEL_ONLY"};
}
console.log(JSON.stringify(modelCheck()));
