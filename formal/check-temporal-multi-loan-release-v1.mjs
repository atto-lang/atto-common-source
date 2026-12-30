// Bounded sequential reference for one slot, two reader ticket IDs and one writer ID.
// Epoch/generation each bounded to two. No native threading or authentication proof.
function verify(){
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const assert=(v,m)=>{if(!v)throw Error(m)};
  const initial={epoch:1,gen:0,phase:"open",slot:"free",issued:0,active:0,alloc:0,drop:0};
  const bits=[1,2,4], modes=["read","read","write"];
  const has=(mask,bit)=>(mask&bit)!==0;
  const settle=s=>{if(s.slot==="drain"&&!s.active){s.slot="free";s.drop++}if(s.phase==="closing"&&s.slot==="free")s.phase="retired";return s};
  const grant=(s,i)=>s.phase==="open"&&s.slot==="live"&&!has(s.issued,bits[i])&&(i===2?s.active===0:!has(s.active,4));
  const valid=(s,t,omit="")=>t.auth&&(omit==="owner"||t.owner===1)&&(omit==="epoch"||t.epoch===s.epoch)&&(omit==="generation"||t.gen===s.gen)&&(omit==="active"||has(s.active,bits[t.id]))&&(omit==="mode"||t.mode===modes[t.id])&&(s.slot==="live"||s.slot==="drain");
  const release=(s,t,omit="")=>valid(s,t,omit)?settle({...s,active:s.active&~bits[t.id]}):s;
  const next=(s,op,i=0)=>{
    if(op==="alloc"&&s.phase==="open"&&s.slot==="free"&&s.gen<2)return {...s,slot:"live",gen:s.gen+1,issued:0,active:0,alloc:s.alloc+1};
    if(op==="grant"&&grant(s,i))return {...s,issued:s.issued|bits[i],active:s.active|bits[i]};
    if(op==="destroy"&&s.phase==="open"&&s.slot==="live")return settle({...s,slot:"drain"});
    if(op==="stop"&&s.phase==="open")return settle({...s,phase:"closing",slot:s.slot==="live"?"drain":s.slot});
    if(op==="restart"&&s.phase==="retired"&&s.epoch<2)return {...s,epoch:s.epoch+1,gen:0,phase:"open",issued:0,active:0};
    return s;
  };
  const seen=new Set([JSON.stringify(initial)]),queue=[initial];
  let states=0,edges=0,checks=0,rejected=0,draining=0,dualReaders=0,writer=0,staleRelease=0;
  const mutants={owner:0,epoch:0,generation:0,active:0,mode:0,earlyReclaim:0,writerConflict:0};
  const enqueue=(s,n)=>{if(eq(s,n))return;edges++;const k=JSON.stringify(n);if(!seen.has(k)){seen.add(k);queue.push(n)}};
  while(queue.length){
    const s=queue.pop();states++;
    assert(s.alloc-s.drop===(s.slot==="free"?0:1),"drop accounting");
    assert((s.active&~s.issued)===0,"unissued loan");
    assert(!has(s.active,4)||(s.active===4),"exclusive writer");
    assert(s.slot!=="free"||s.active===0,"reclaimed live loan");
    assert(s.phase!=="retired"||(s.slot==="free"&&s.active===0),"early retire");
    assert(s.phase==="open"||!bits.some((_,i)=>grant(s,i)),"admission after stop");
    if(s.active===3)dualReaders++;
    if(s.active===4)writer++;
    if(s.slot==="drain"&&s.active){draining++;mutants.earlyReclaim++}
    if(s.slot==="live"&&s.phase==="open"&&s.active&&s.active!==4&&!has(s.issued,4))mutants.writerConflict++;
    const registered=bits.flatMap((b,i)=>has(s.active,b)?[JSON.stringify([1,s.epoch,s.gen,i,modes[i]])]:[]);
    for(const owner of [1,2])for(const epoch of [1,2])for(const gen of [0,1,2])for(const id of [0,1,2])for(const mode of ["read","write"])for(const auth of [false,true]){
      const t={owner,epoch,gen,id,mode,auth};
      const oracle=auth&&registered.includes(JSON.stringify([owner,epoch,gen,id,mode]));
      assert(valid(s,t)===oracle,"authority mismatch");
      const n=release(s,t);checks++;
      if(!oracle){rejected++;assert(eq(s,n),"invalid release mutated state");if(auth&&owner===1&&(epoch!==s.epoch||gen!==s.gen))staleRelease++}
      else {assert(n.active===(s.active&~bits[id]),"release affected sibling");assert(eq(release(n,t),n),"duplicate release");if(n.slot==="free")assert(n.active===0,"premature free");enqueue(s,n)}
      for(const m of ["owner","epoch","generation","active","mode"])if(valid(s,t,m)!==oracle)mutants[m]++;
    }
    for(const op of ["alloc","destroy","stop","restart"])enqueue(s,next(s,op));
    for(let i=0;i<3;i++)enqueue(s,next(s,"grant",i));
  }
  assert(dualReaders&&writer&&draining&&staleRelease,"missing lifecycle coverage");
  for(const [m,v] of Object.entries(mutants))assert(v>0,"missing negative control "+m);
  return {states,edges,checks,rejected,draining,dualReaders,writer,staleRelease,negativeControls:mutants};
}
console.log(JSON.stringify(verify()));
