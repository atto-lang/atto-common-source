// SOURCE_FREE_MODEL_ONLY: serial abstract unwinder, not runtime or compiler evidence.
// Frame scratch need is a trusted transitive bound; no allocation, nested handler fault,
// cancellation, concurrent scheduler, or physical stack refinement is proved here.
function emergencyUnwindModel(normalCap, emergencyCap, mutation="none"){
  // Each admitted frame has an ordinary footprint and a worst-case *transitive*
  // cleanup scratch requirement. The model assumes the latter has been proved.
  const assert=(x,msg)=>{if(!x)throw Error(msg)};
  const start={frames:[],phase:"run",scratch:0,done:false};
  const seen=new Set([JSON.stringify(start)]),queue=[start];
  let transitions=0,denials=0,overflowWitness=0,unwindCompletions=0,peakScratch=0;
  const sum=s=>s.frames.reduce((n,f)=>n+f.bytes,0);
  const check=s=>{
    assert(sum(s)<=normalCap,"ordinary capacity encroaches emergency reserve");
    assert(s.frames.every(f=>f.need<=emergencyCap),"unfunded cleanup requirement");
    assert(s.scratch>=0&&s.scratch<=emergencyCap,"scratch exceeds emergency reserve");
    assert(sum(s)+s.scratch<=normalCap+emergencyCap,"total capacity overflow");
    if(s.phase==="handler"){
      assert(s.frames.length>0,"handler frame retired before completion");
      assert(s.scratch===s.frames.at(-1).need,"handler scratch not reserved exactly");
    }else assert(s.scratch===0,"scratch retained outside handler");
    if(s.done)assert(s.phase==="done"&&s.frames.length===0,"early terminal publication");
  };
  function add(s){
    transitions++;check(s);
    peakScratch=Math.max(peakScratch,s.scratch);
    const k=JSON.stringify(s);if(!seen.has(k)){seen.add(k);queue.push(s);}
  }
  for(let i=0;i<queue.length;i++){
    const s=queue[i];check(s);
    if(s.phase==="run"){
      for(let bytes=1;bytes<=3;bytes++)for(let need=0;need<=emergencyCap+1;need++){
        const limit=mutation==="borrow_emergency"?normalCap+emergencyCap:normalCap;
        if(sum(s)+bytes<=limit&&(need<=emergencyCap||mutation==="unfunded_handler")){
          add({...s,frames:[...s.frames,{bytes,need}]});
        }else{
          denials++;
          if(sum(s)+bytes>normalCap&&need<=emergencyCap&&s.frames.length){
            overflowWitness++;
            add({...s,phase:"unwind"});
          }
        }
      }
      if(s.frames.length)add({...s,phase:"unwind"});
      else add({...s,phase:"done",done:true});
    }else if(s.phase==="unwind"){
      if(s.frames.length){
        const top=s.frames.at(-1);
        add({...s,phase:"handler",scratch:mutation==="skip_reserve"?0:top.need,frames:mutation==="early_retire"?s.frames.slice(0,-1):s.frames});
      }else{
        unwindCompletions++;
        add({...s,phase:"done",done:true});
      }
    }else if(s.phase==="handler"){
      // A handler may use its declared transitive scratch but cannot admit a
      // fresh ordinary guest frame or start a second simultaneous unwinder.
      denials+=2;
      if(mutation==="double_dispatch")add({...s,scratch:s.scratch*2});
      if(mutation==="early_publish")add({...s,done:true});
      add({...s,phase:"unwind",scratch:0,frames:s.frames.slice(0,-1)});
    }
  }
  return {states:seen.size,transitions,denials,overflowWitness,unwindCompletions,peakScratch};
}

function runEmergencyTests(){
  let totals={states:0,transitions:0,denials:0,overflowWitness:0,unwindCompletions:0};
  for(let n=1;n<=5;n++)for(let e=1;e<=3;e++){
    const r=emergencyUnwindModel(n,e);
    if(!r.overflowWitness||!r.unwindCompletions||r.peakScratch!==e)throw Error("missing coverage");
    for(const k of Object.keys(totals))totals[k]+=r[k];
  }
  let mutations={};
  for(const m of ["borrow_emergency","unfunded_handler","skip_reserve","early_retire","double_dispatch","early_publish"]){
    try{emergencyUnwindModel(3,2,m)}catch(e){mutations[m]=e.message;continue}
    throw Error("undetected mutant: "+m);
  }
  return {profiles:15,...totals,mutations};
}

console.log(JSON.stringify(runEmergencyTests()));
