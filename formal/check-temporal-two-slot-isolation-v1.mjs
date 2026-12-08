// Abstract bounded two-slot reference; no allocator or native concurrency proof.
function verifyMultiSlot(){
  const assert=(v,m)=>{if(!v)throw Error(m)};
  const copy=x=>JSON.parse(JSON.stringify(x));
  const fresh=()=>({gen:0,phase:"free",loan:false,issued:false,alloc:0,drop:0});
  const initial={epoch:1,phase:"open",slots:[fresh(),fresh()]};
  const settle=s=>{for(const q of s.slots)if(q.phase==="drain"&&!q.loan){q.phase="free";q.drop++}if(s.phase==="closing"&&s.slots.every(q=>q.phase==="free"))s.phase="retired";return s};
  function step(s,op,i=0){
    const n=copy(s),q=n.slots[i];
    if(op==="alloc"){if(n.phase!=="open"||q.phase!=="free"||q.gen===2)return null;q.gen++;q.phase="live";q.issued=false;q.alloc++}
    else if(op==="loan"){if(n.phase!=="open"||q.phase!=="live"||q.issued)return null;q.loan=true;q.issued=true}
    else if(op==="release"){if(!q.loan)return null;q.loan=false}
    else if(op==="destroy"){if(n.phase!=="open"||q.phase!=="live")return null;q.phase="drain"}
    else if(op==="stop"){if(n.phase!=="open")return null;n.phase="closing";for(const v of n.slots)if(v.phase==="live")v.phase="drain"}
    else if(op==="restart"){if(n.phase!=="retired"||n.epoch===2)return null;n.phase="open";n.epoch++;for(const v of n.slots){v.gen=0;v.issued=false}}
    else throw Error(op);
    return settle(n);
  }
  const key=JSON.stringify, queue=[initial], seen=new Set([key(initial)]);
  let states=0,transitions=0,authorityChecks=0,drainingChecks=0,retirements=0,crossSlotChecks=0,foreignRejects=0;
  const mutants={owner:0,slot:0,epoch:0,generation:0,type:0,auth:0,earlyRetirement:0};
  const identity=(actor,epoch,slot,gen,type)=>[actor,epoch,slot,gen,type].join(":");
  while(queue.length){
    const s=queue.pop();states++;
    assert(s.phase!=="retired"||s.slots.every(q=>q.phase==="free"&&!q.loan),"retired with live slot");
    if(s.phase==="closing")assert(s.slots.some(q=>q.loan),"closing without loans");
    for(let i=0;i<2;i++){
      const q=s.slots[i];assert(q.alloc-q.drop===(q.phase==="free"?0:1),"drop accounting");
      assert(!q.loan||q.phase!=="free","loan on reclaimed slot");
      if(q.loan&&q.phase==="drain")drainingChecks++;
      // Logical owner/type identity; actual authentication and CPU ordering are outside model.
      const expected=q.loan?identity(1,s.epoch,i,q.gen,i):null;
      for(const actor of [1,2])for(const epoch of [1,2])for(const slot of [0,1])for(const gen of [0,1,2])for(const type of [0,1])for(const auth of [false,true]){
        const oracle=auth&&identity(actor,epoch,slot,gen,type)===expected;
        const allowed=(skip="")=>q.loan&&(skip==="auth"||auth)&&(skip==="owner"||actor===1)&&(skip==="epoch"||epoch===s.epoch)&&(skip==="slot"||slot===i)&&(skip==="generation"||gen===q.gen)&&(skip==="type"||type===i);
        assert(allowed()===oracle,"identity mismatch");authorityChecks++;
        if(actor===2){assert(!allowed(),"foreign owner");foreignRejects++}
        for(const m of ["owner","slot","epoch","generation","type","auth"])if(allowed(m)!==oracle)mutants[m]++;
      }
      for(const op of ["alloc","loan","release","destroy"]){
        const n=step(s,op,i);if(!n)continue;
        assert(key(n.slots[1-i])===key(s.slots[1-i]),"collateral change");
        crossSlotChecks++;enqueue(n);
      }
    }
    for(const op of ["stop","restart"]){const n=step(s,op);if(!n)continue;if(op==="stop"&&n.slots.some(q=>q.loan)){assert(n.phase==="closing","premature retirement");mutants.earlyRetirement++}if(n.phase==="retired")retirements++;enqueue(n)}
    function enqueue(n){transitions++;if(!seen.has(key(n))){seen.add(key(n));queue.push(n)}}
  }
  for(const [name,n] of Object.entries(mutants))assert(n>0,"missing negative control "+name);
  assert(drainingChecks&&retirements&&crossSlotChecks,"missing lifecycle coverage");
  return {states,transitions,authorityChecks,foreignRejects,crossSlotChecks,drainingChecks,retirements,negativeControlWitnesses:mutants};
}
console.log(JSON.stringify(verifyMultiSlot()));
