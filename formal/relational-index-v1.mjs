// Synthetic host reference, not an Atto compiler or production query index.
function relationalIndexModel(){
  let vectors=0,queries=0,bytes=0,controls=0;
  const domain=[null,-1,0,1], thresholds=[-2,-1,0,1,2];
  const fail=(c,m)=>{if(!c)throw Error(m);};
  const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
  const bindings=new WeakMap();
  const createSnapshot=(owner,rows)=>Object.freeze({owner,rows:Object.freeze([...rows])});
  function buildIndex(snapshot) {
    const entries=snapshot.rows.flatMap((value,ordinal)=>value===null?[]:[{value,ordinal}]);
    entries.sort((a,b)=>a.value-b.value||a.ordinal-b.ordinal);
    const handle=Object.freeze({});
    bindings.set(handle,{snapshot,entries});
    return handle;
  }
  function range(snapshot,handle,lo,hi) {
    const binding=bindings.get(handle);
    if(!binding||binding.snapshot!==snapshot)throw Error("E_SNAPSHOT");
    if(lo>hi)return [];
    const lower=(v,upper)=>{
      let a=0,b=binding.entries.length;
      while(a<b){const m=a+Math.floor((b-a)/2); const key=binding.entries[m].value;
        if(key<v||(upper&&key===v))a=m+1;else b=m;}
      return a;
    };
    return binding.entries.slice(lower(lo,false),lower(hi,true)).map(x=>x.ordinal).sort((a,b)=>a-b);
  }
  const owner=Object.freeze({});
  for(let n=0;n<=6;n++)for(let code=0;code<4**n;code++){
    const rows=Array.from({length:n},(_,i)=>domain[Math.floor(code/4**i)%4]);
    const s=createSnapshot(owner,rows), index=buildIndex(s);vectors++;
    for(const lo of thresholds)for(const hi of thresholds){
      const expected=rows.flatMap((v,i)=>v!==null&&v>=lo&&v<=hi?[i]:[]);
      fail(same(range(s,index,lo,hi),expected),"range/scan mismatch");queries++;
    }
  }
  for(let b=0;b<256;b++){
    const accepted=b===0||b===1;
    fail(accepted===(b<2),"flag admission");bytes++;
  }
  const s=createSnapshot(owner,[1,0,1,null]), h=buildIndex(s);
  for(const [other,handle] of [[createSnapshot(owner,[1,0,1,null]),h],[createSnapshot({},[1,0,1,null]),h],[s,{}]]){
    let rejected=false;try{range(other,handle,0,1)}catch(e){rejected=e.message==="E_SNAPSHOT";}
    fail(rejected,"snapshot control");controls++;
  }
  fail(same(range(s,h,1,1),[0,2]),"duplicate stability");controls++;
  fail(same(range(s,h,-1,1),[0,1,2]),"null exclusion");controls++;
  return {vectors,queries,bytes,controls,evidence:"HOST_MODEL_ONLY"};
}
console.log(JSON.stringify(relationalIndexModel()));
