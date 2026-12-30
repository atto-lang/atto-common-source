// Finite transaction/ownership model, not production allocator refinement.
// Two distinct content values, bounded nonwrapping epochs, one destination slot.
function verifyPromotionTransaction() {
  const initial = {src:1, srcEpoch:0, phase:0, loan:null, slot:0, slotEpoch:0,
    bytes:0, receipt:null, output:null, stale:null};
  const actions = ['validate','reserve','copy-good','copy-bad','verify','publish','abort',
    'mutate','retire','reuse','release','release-stale'];
  function step(s,a,mutant) {
    const t = {...s};
    switch(a) {
      case 'validate':
        if(s.phase!==0 || s.src!==1 || s.output!==null) return null;
        t.phase=1;t.loan={epoch:s.srcEpoch,content:s.src};return t;
      case 'reserve':
        if(s.phase!==1 || s.slot!==0 || s.slotEpoch===3) return null;
        t.phase=2;t.slot=1;t.slotEpoch++;t.receipt=t.slotEpoch;return t;
      case 'copy-good': case 'copy-bad':
        if(s.phase!==2) return null;
        t.phase=3;t.slot=2;t.bytes=a==='copy-good'?s.loan.content:2;return t;
      case 'verify':
        if(s.phase!==3 || (s.bytes!==s.loan.content && mutant!=='skip-copy-equality')) return null;
        t.phase=4;return t;
      case 'publish':
        if(s.phase!==4 && !(mutant==='early-publication' && s.phase===2)) return null;
        t.output={epoch:s.receipt,content:s.bytes};
        t.slot=3;t.phase=0;t.loan=null;t.receipt=null;return t;
      case 'abort':
        if(s.phase===0) return null;
        t.phase=0;t.loan=null;t.receipt=null;
        if(mutant!=='leak-on-abort'){t.slot=0;t.bytes=0;}
        return t;
      case 'mutate':
        if(s.src===0 || (s.phase!==0 && mutant!=='write-during-loan')) return null;
        t.src=3-s.src;return t;
      case 'retire':
        if(s.src===0 || (s.phase!==0 && mutant!=='retire-during-loan')) return null;
        t.src=0;return t;
      case 'reuse':
        if(s.src!==0 || s.phase!==0 || s.srcEpoch===3) return null;
        t.src=1;t.srcEpoch++;return t;
      case 'release':
        if(s.output===null || s.slot!==3 || s.output.epoch!==s.slotEpoch) return null;
        t.stale=s.output.epoch;t.output=null;t.slot=0;t.bytes=0;return t;
      case 'release-stale':
        if(s.stale===null || s.output===null || s.stale===s.slotEpoch || mutant!=='stale-release') return null;
        t.slot=0;t.bytes=0;return t;
      default:throw Error('unknown transition');
    }
  }
  function invariant(s) {
    if(s.phase!==0 && (s.loan===null || s.src!==1 || s.loan.content!==s.src ||
        s.loan.epoch!==s.srcEpoch)) throw Error('loan stability');
    if(s.phase===0 && (s.loan!==null || s.receipt!==null)) throw Error('terminal transaction residue');
    if(s.phase===1 && (s.slot!==0 || s.receipt!==null)) throw Error('reservation before allocation');
    if(s.phase>=2 && (s.receipt!==s.slotEpoch || s.receipt===null)) throw Error('reservation identity');
    if(s.phase===2 && (s.slot!==1 || s.bytes!==0)) throw Error('uninitialized reservation');
    if(s.phase>=3 && s.slot!==2) throw Error('copy stage');
    if(s.phase===4 && s.bytes!==s.loan.content) throw Error('copy verification');
    if(s.output!==null && (s.phase!==0 || s.slot!==3 || s.output.epoch!==s.slotEpoch ||
        s.output.content!==1 || s.bytes!==s.output.content)) throw Error('published ownership/content');
    if(s.phase===0 && s.output===null && (s.slot!==0 || s.bytes!==0)) throw Error('leaked destination');
  }
  function explore(mutant='none') {
    const queue=[{state:initial,trace:[]}], seen=new Set([JSON.stringify(initial)]);
    let edges=0;
    const covers=new Set();
    for(let i=0;i<queue.length;i++){
      const {state:s,trace}=queue[i];
      for(const action of actions){
        const n=step(s,action,mutant);
        if(n===null){
          if(action==='release-stale' && s.stale!==null && s.output!==null && s.stale!==s.slotEpoch)
            covers.add('stale-release-denied');
          if(action==='validate' && s.phase===0 && s.src===2 && s.output===null)
            covers.add('invalid-source-denied');
          continue;
        }
        edges++;
        try {
          invariant(n);
          if(action==='abort' && (n.src!==s.src || n.srcEpoch!==s.srcEpoch || n.output!==s.output))
            throw Error('rollback changed source or prior owner');
        } catch(e) {return {violation:e.message,trace:[...trace,action]};}
        if(action==='publish')covers.add('publish');
        if(action==='abort' && s.phase===3 && s.bytes===2)covers.add('corrupt-copy-rollback');
        if(action==='retire' && s.output!==null)covers.add('source-retired-after-publish');
        if(action==='reserve' && s.slotEpoch>0)covers.add('slot-reuse');
        const key=JSON.stringify(n);
        if(!seen.has(key)){seen.add(key);queue.push({state:n,trace:[...trace,action]});}
      }
    }
    return {states:queue.length,edges,covers:[...covers].sort()};
  }
  const baseline=explore();
  if(baseline.violation || baseline.covers.length!==6)throw Error('baseline failed or vacuous: '+JSON.stringify(baseline));
  const mutants={};
  for(const m of ['skip-copy-equality','early-publication','leak-on-abort','write-during-loan','retire-during-loan','stale-release']){
    const result=explore(m);
    if(!result.violation)throw Error('undetected mutation: '+m);
    mutants[m]=result;
  }
  return {scope:'bounded transaction model; no real allocation or concurrency refinement',baseline,mutants};
}
console.log(JSON.stringify(verifyPromotionTransaction()));
