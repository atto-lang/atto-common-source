import assert from 'node:assert/strict';

// Three sessions, two read credits, one reserved cleanup credit.
// Counts include finished but unobserved work. No scheduler fairness assumption.
const R=2,C=1, initial={slots:['idle','idle','idle'],reads:0,closes:0};
const actions=['submit','cancel','finish','fail','poll','close','close-finish','close-poll','stale-poll'];
const readHeld=s=>['read','cancelled','ready','drained','failed'].includes(s);
const closeHeld=s=>['closing','close-ready'].includes(s);
function step(s,i,a,mutant='') {
  const p=s.slots[i],deny=()=>[s,false];
  const next=(phase,dr=0,dc=0)=>[{slots:s.slots.map((v,j)=>i===j?phase:v),reads:s.reads+dr,closes:s.closes+dc},true];
  switch(a){
    case 'submit':return p==='idle'&&(s.reads<R||mutant==='over-admit')?next('read',1):deny();
    case 'cancel':return p==='read'?next('cancelled',mutant==='early-cancel'?-1:0):deny();
    case 'finish':case 'fail':return ['read','cancelled'].includes(p)?next(p==='cancelled'?'drained':a==='fail'?'failed':'ready',mutant==='early-finish'?-1:0):deny();
    case 'poll':return ['ready','drained','failed'].includes(p)?next(p==='failed'?'retired':'idle',mutant==='leak-read'?0:-1):deny();
    case 'close':return ['idle','retired'].includes(p)&&s.closes<C&&(mutant!=='steal-cleanup'||s.reads<R)?next('closing',0,1):deny();
    case 'close-finish':return p==='closing'?next('close-ready'):deny();
    case 'close-poll':return p==='close-ready'?next('closed',0,-1):deny();
    case 'stale-poll':return mutant==='stale-release'&&readHeld(p)?next(p,-1):deny();
    default:throw new Error(a);
  }
}
function explore(mutant=''){
  const key=JSON.stringify,seen=new Set([key(initial)]),queue=[initial];let transitions=0,checks=0;
  function inv(p,msg){checks++;assert.ok(p,msg);}
  for(let n=0;n<queue.length;n++)for(let i=0;i<3;i++)for(const a of actions){
    const s=queue[n],[t,ok]=step(s,i,a,mutant),p=s.slots[i];transitions++;
    inv(t.reads>=0&&t.reads<=R,'read budget');
    inv(t.closes>=0&&t.closes<=C,'cleanup budget');
    inv(t.reads===t.slots.filter(readHeld).length,'read credit conservation');
    inv(t.closes===t.slots.filter(closeHeld).length,'close credit conservation');
    inv(a!=='stale-poll'||(!ok&&key(s)===key(t)),'stale ticket');
    inv(ok||key(s)===key(t),'denial mutation');
    inv(!(a==='close'&&['idle','retired'].includes(p)&&s.closes<C)||ok,'reserved cleanup capacity');
    inv(!(a==='submit'&&s.reads===R)||!ok,'saturated admission');
    inv(p!=='closed'||(!ok&&key(s)===key(t)),'closed state reused');
    if(!seen.has(key(t))){seen.add(key(t));queue.push(t);}
  }
  return {states:seen.size,transitions,checks};
}
const result=explore();
for(const mutant of ['over-admit','early-cancel','early-finish','leak-read','steal-cleanup','stale-release'])assert.throws(()=>explore(mutant),{name:'AssertionError'});
console.log('PASS shared credit model',JSON.stringify(result),'6 mutants rejected');
