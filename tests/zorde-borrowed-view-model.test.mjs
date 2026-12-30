// Finite abstract model of compiler-owned read loans. Not runtime authority.
import assert from 'node:assert/strict';
import test from 'node:test';
const MAX=3;
const initial={live:true,epoch:0,content:0,loan:null,witness:null};
function next(s,action,mutant='none'){
  const t={...s};
  const locked=s.loan!==null;
  switch(action){
    case 'acquire':
      if(!s.live||locked)return null;
      t.loan={epoch:s.epoch,content:s.content};return t;
    case 'scan':
      if(!s.live||!locked||s.loan.epoch!==s.epoch)return null;
      t.witness={epoch:s.epoch,content:s.content};return t;
    case 'release':
      if(!locked)return null;
      t.loan=null;t.witness=null;return t;
    case 'write':
      if(!s.live||(locked&&mutant!=='write_during_loan'))return null;
      t.content=1-s.content;return t;
    case 'retire':
      if(!s.live||(locked&&mutant!=='retire_during_loan'))return null;
      t.live=false;t.witness=null;return t;
    case 'reuse':
      if(s.live||s.epoch===MAX)return null;
      t.live=true;t.epoch++;t.content=1-s.content;return t;
    case 'suspend':
      if(!s.live||!locked||mutant!=='loan_escape')return null;
      t.loan={...s.loan,escaped:true};return t;
    case 'forge':
      if(!s.live||locked||mutant!=='forge_status')return null;
      t.witness={epoch:s.epoch,content:s.content};return t;
    default:throw Error('unknown action');
  }
}
function invariant(s){
  if(s.loan!==null)assert.ok(s.live&&s.loan.epoch===s.epoch&&s.loan.content===s.content&&!s.loan.escaped,'loan stability');
  if(s.witness!==null)assert.ok(s.loan!==null&&s.live&&s.witness.epoch===s.epoch&&s.witness.content===s.content,'witness bound to live view');
}
function explore(mutant='none'){
  const q=[initial],seen=new Set([JSON.stringify(initial)]);let transitions=0;
  for(let i=0;i<q.length;i++){
    const s=q[i];invariant(s);
    for(const a of ['acquire','scan','release','write','retire','reuse','suspend','forge']){
      const n=next(s,a,mutant);if(n===null)continue;
      transitions++;invariant(n);const key=JSON.stringify(n);
      if(!seen.has(key)){seen.add(key);q.push(n);}
    }
  }
  return {states:q.length,transitions};
}
test('bounded loan stability and no forged scan witness; four faulty controls',()=>{
  assert.deepEqual(explore(),{states:32,transitions:62});
  for(const m of ['write_during_loan','retire_during_loan','loan_escape','forge_status'])
    assert.throws(()=>explore(m),/loan stability|witness bound/);
});
test('subtraction-based byte-view bounds and scan induction, exhaustive small domain',()=>{
  let checks=0;
  for(let size=0;size<=8;size++)for(let offset=-1;offset<=9;offset++)for(let extent=-1;extent<=9;extent++){
    const allowed=offset>=0&&extent>=0&&offset<=size&&extent<=size-offset;
    assert.equal(allowed,offset>=0&&extent>=0&&offset+extent<=size);checks++;
    if(!allowed)continue;
    for(let i=0;i<=extent;i++)for(let count=0;count<=i;count++){
      assert.ok(count<=i&&i<=extent);checks++;
      if(i<extent)for(const delta of [0,1]){
        assert.ok(offset+i<size&&count+delta<=i+1&&i+1<=extent);checks++;
      }
    }
  }
  assert.equal(checks,3960);
});
