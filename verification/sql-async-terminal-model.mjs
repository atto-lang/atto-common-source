import assert from 'node:assert/strict';

// Abstract finite single-owner, single-credit lifecycle. Completion consumes
// the exact opaque ticket, not merely its serial. Closed state is terminal.
const initial={serial:0,phase:'idle',retired:false,uncertain:false};
const actions=['submit','cancel','read-ok','read-fail','read-close-fail','poll','close','close-ok','close-fail','forged-poll','forged-cancel','foreign-close'];
function step(s,a,mutant=''){
  const denied=()=>[s,'denied'];
  const next=(phase,outcome,patch={})=>[{...s,phase,...patch},outcome];
  if(a==='forged-poll'||a==='forged-cancel'){
    if(mutant!=='value-ticket')return denied();
    a=a==='forged-poll'?'poll':'cancel';
  }
  switch(a){
    case 'submit': return s.phase==='idle'&&(!s.retired||mutant==='reopen')&&s.serial<3?next('read','submitted',{serial:s.serial+1}):denied();
    case 'cancel': return s.phase==='read'?next('cancelled','cancelled'):s.phase==='closing'&&mutant==='cancel-close'?next('closed','cancelled'):denied();
    case 'read-ok': case 'read-fail': case 'read-close-fail': {
      if(!['read','cancelled'].includes(s.phase))return denied();
      const fail=a!=='read-ok';
      return next(s.phase==='cancelled'?'drained':fail?'failed':'ready','read-finished',{retired:s.retired||fail,uncertain:s.uncertain||a==='read-close-fail'});
    }
    case 'poll': {
      const out={ready:'rows',drained:'cancelled',failed:'read-failure','close-ready':'closed-ok','close-failed':'closed-failure'}[s.phase];
      if(!out)return denied();
      const close=s.phase.startsWith('close-');
      return next(close?(mutant==='duplicate-close'?s.phase:'closed'):'idle',out);
    }
    case 'close': return s.phase==='idle'||(mutant==='close-before-drain'&&s.phase==='read')?next('closing','close-started',{retired:true}):denied();
    case 'close-ok': case 'close-fail': {
      if(s.phase!=='closing')return denied();
      const failure=a==='close-fail'||(s.uncertain&&mutant!=='forget-uncertain');
      return next(failure?'close-failed':'close-ready','close-finished',{uncertain:s.uncertain||a==='close-fail'});
    }
    default:return denied();
  }
}
function explore(mutant=''){
  const key=s=>JSON.stringify(s); const seen=new Set([key(initial)]),queue=[initial];let transitions=0,checks=0;
  const inv=(p,m)=>{checks++;assert.ok(p,m);};
  for(let i=0;i<queue.length;i++)for(const a of actions){
    const s=queue[i],[t,o]=step(s,a,mutant);transitions++;
    inv(t.serial>=s.serial&&t.serial<=3,'serial domain');
    inv(!s.retired||t.retired,'retirement irreversible');
    inv(!s.uncertain||t.uncertain,'uncertainty irreversible');
    inv(!['forged-poll','forged-cancel','foreign-close'].includes(a)||(o==='denied'&&key(s)===key(t)),'foreign/forged action');
    inv(o!=='submitted'||(!s.retired&&s.phase==='idle'),'read after retirement');
    inv(o!=='close-started'||(s.phase==='idle'&&t.retired),'close before drain');
    inv(o!=='cancelled'||(a==='poll'||s.phase==='read'),'cancelled terminal cleanup');
    inv(!(a==='poll'&&s.phase==='drained')||o==='cancelled','cancelled publication');
    inv(o!=='closed-ok'||(!s.uncertain&&t.phase==='closed'),'uncertain/duplicate close success');
    inv(o!=='closed-failure'||t.phase==='closed','duplicate close failure');
    inv(s.phase!=='closed'||(o==='denied'&&key(s)===key(t)),'closed state reused');
    inv(o!=='denied'||key(s)===key(t),'denial changed state');
    if(!seen.has(key(t))){seen.add(key(t));queue.push(t);}
  }
  return {states:seen.size,transitions,checks};
}
const result=explore();
for(const mutant of ['value-ticket','reopen','cancel-close','duplicate-close','close-before-drain','forget-uncertain'])assert.throws(()=>explore(mutant),{name:'AssertionError'});
console.log('PASS asynchronous terminal lifecycle',JSON.stringify(result),'6 mutants rejected');
