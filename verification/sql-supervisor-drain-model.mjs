import assert from 'node:assert/strict';
// Two sessions share one read and one close credit. One incarnation each.
const initial=[{phase:'idle',dead:false},{phase:'idle',dead:false}];
const read=p=>['read','ready'].includes(p),close=p=>['closing','close-ok','close-error'].includes(p);
const terminal=p=>['closed','close-failed'].includes(p);
const actions=['submit','owner-poll','owner-close','terminate','supervisor','finish-read','finish-close','fail-close','foreign-supervisor'];
function step(s,i,a,mutant=''){
  const slot=s[i],p=slot.phase,d=slot.dead;
  const deny=()=>[s,'denied'];
  const next=(phase,out,dead=d)=>[s.map((x,j)=>j===i?{phase,dead}:x),out];
  const canRead=!s.some(x=>read(x.phase)),canClose=!s.some(x=>close(x.phase));
  switch(a){
    case 'submit':return p==='idle'&&canRead&&(!d||mutant==='dead-submit')?next('read','submitted'):deny();
    case 'owner-poll':if(d&&mutant!=='dead-publish')return deny();
      return p==='ready'?next('idle','rows'):p==='close-ok'?next('closed','closed'):p==='close-error'?next('close-failed','failed'):deny();
    case 'owner-close':return !d&&p==='idle'&&canClose?next('closing','close-start'):deny();
    case 'terminate':return !d?next(p,'revoked',true):deny();
    case 'foreign-supervisor':return mutant==='foreign-death'&&!d?next(p,'revoked',true):deny();
    case 'supervisor':if(!d)return deny();
      if(p==='read')return mutant==='early-drain'?next('idle','discard'):deny();
      if(p==='ready')return next('idle',mutant==='supervisor-rows'?'rows':'discard');
      if(p==='idle'&&canClose)return next('closing','close-start');
      if(p==='close-ok')return next('closed','closed');
      if(p==='close-error')return next(mutant==='false-close'?'closed':'close-failed',mutant==='false-close'?'closed':'failed');
      return deny();
    case 'finish-read':return p==='read'?next('ready','finished'):deny();
    case 'finish-close':case 'fail-close':return p==='closing'?next(a==='finish-close'?'close-ok':'close-error','finished'):deny();
    default:throw new Error(a);
  }
}
function explore(mutant=''){
  const key=JSON.stringify,queue=[initial],seen=new Set([key(initial)]);let transitions=0,checks=0;
  const inv=(ok,label)=>{checks++;assert.ok(ok,label);};
  for(let q=0;q<queue.length;q++)for(let i=0;i<2;i++)for(const a of actions){
    const s=queue[q],[t,out]=step(s,i,a,mutant),p=s[i].phase;transitions++;
    inv(t.filter(x=>read(x.phase)).length<=1,'read capacity');
    inv(t.filter(x=>close(x.phase)).length<=1,'close capacity');
    inv(!s[i].dead||t[i].dead,'revocation irreversible');
    inv(a!=='foreign-supervisor'||(out==='denied'&&key(s)===key(t)),'foreign supervisor');
    inv(!(s[i].dead&&a.startsWith('owner-'))||out==='denied','owner after termination');
    inv(!(s[i].dead&&a==='submit')||out==='denied','submit after termination');
    inv(out!=='rows'||(a==='owner-poll'&&!s[i].dead&&p==='ready'),'result after termination');
    inv(!read(p)||read(t[i].phase)||p==='ready','release before worker finish');
    inv(out!=='closed'||p==='close-ok','uncertain close success');
    inv(!terminal(p)||terminal(t[i].phase),'terminal reuse');
    inv(out!=='denied'||key(s)===key(t),'denial mutation');
    if(!seen.has(key(t))){seen.add(key(t));queue.push(t);}
  }
  return {states:seen.size,transitions,checks};
}
const result=explore();
for(const mutant of ['dead-submit','dead-publish','early-drain','supervisor-rows','false-close','foreign-death'])assert.throws(()=>explore(mutant),{name:'AssertionError'});
console.log('PASS supervisor drain model',JSON.stringify(result),'6 mutants rejected');
