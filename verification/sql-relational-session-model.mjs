// Finite reference model for an owner-confined relational read session.
// Not a scheduler, production provider, authenticated admission or unbounded proof.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const kinds=['INT','TEXT','BOOL','FLOAT'];
const c=(name,kind,nullable=false,hasDefault=false)=>({name,kind,nullable,hasDefault});
const table=(name,columns)=>({name,columns});
function fingerprint(tables){
  const id=s=>typeof s==='string'&&/^[a-z_][a-z0-9_]{0,127}$/.test(s);
  assert.ok(Array.isArray(tables)&&tables.length>=1&&tables.length<=128);
  const ordered=[...tables].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  const fields=['atto.sql.logical-schema.v1',String(ordered.length)], seen=new Set();
  for(const t of ordered){
    assert.ok(id(t.name)&&!seen.has(t.name));seen.add(t.name);
    assert.ok(Array.isArray(t.columns)&&t.columns.length>=1&&t.columns.length<=256);
    fields.push(t.name,String(t.columns.length));const names=new Set();
    for(const v of t.columns){
      assert.ok(id(v.name)&&!names.has(v.name)&&kinds.includes(v.kind)&&typeof v.nullable==='boolean'&&typeof v.hasDefault==='boolean');
      names.add(v.name);fields.push(v.name,v.kind,v.nullable?'1':'0',v.hasDefault?'1':'0');
    }
  }
  const h=createHash('sha256');for(const field of fields){const bytes=Buffer.from(field,'utf8');h.update(String(bytes.length)+':','ascii');h.update(bytes);}return h.digest('hex');
}
const orders=table('orders',[c('id','INT'),c('note','TEXT',true)]),users=table('users',[c('id','INT')]);
const golden='bedee177bd92f194d724774b213b64d2d3efb5a6fd0f47a3efd8b6bee57af000';
assert.equal(fingerprint([orders,users]),golden);
assert.equal(fingerprint([users,orders]),golden);
let variants=0;
for(const kind of kinds)for(const nullable of [false,true])for(const hasDefault of [false,true]){
  assert.equal(fingerprint([table('orders',[c('id',kind,nullable,hasDefault),orders.columns[1]]),users])===golden,kind==='INT'&&!nullable&&!hasDefault);variants++;
}
assert.notEqual(fingerprint([table('orders',[...orders.columns].reverse()),users]),golden);
for(const invalid of [[],[orders,orders],[table('UPPER',orders.columns)],[table('orders',[])],[table('orders',[orders.columns[0],orders.columns[0]])]])assert.throws(()=>fingerprint(invalid));
console.log('PASS schema encoding: Java golden matched, 16 field variants, five invalid schemas');

// Finite state: generation, owner, closed, cursor generation, next ticket,
// in-flight ticket, cancelled. Cancel retains credit until exact completion.
// Close/handoff allowed only after transport drain. No unbounded counters.
const initial=[1,1,0,0,1,0,0];
const actions=['open','read','cancel','close','handoff','foreign','stale','bad-schema','over-budget',...Array.from({length:6},(_,i)=>`finish:${1+Math.floor(i/3)}:${1+i%3}`)];
function step(s,a,mutant=''){
  const [g,o,closed,cursor,next,pending,cancelled]=s;
  if(['foreign','stale','bad-schema','over-budget'].includes(a)){
    if(mutant==='admit-invalid'&&a==='bad-schema'&&!closed&&!cursor&&!pending)return [[g,o,closed,g,next,0,0],'opened'];
    return [s,'denied'];
  }
  if(a==='handoff'){
    if(g===2||pending)return [s,'denied'];
    return [[g+1,3-o,0,mutant==='retain-cursor'?cursor:0,1,0,0],'handoff'];
  }
  if(closed)return [s,'denied'];
  if(a==='close'&&!pending)return [[g,o,1,mutant==='close-leak'?cursor:0,next,0,0],'closed'];
  if(a==='open'&&!cursor&&!pending)return [[g,o,0,g,next,0,0],'opened'];
  if(a==='read'&&cursor===g&&!pending&&next<=3)return [[g,o,0,cursor,next+1,next,0],'pending'];
  if(a==='cancel'&&pending&&!cancelled)return [[g,o,0,cursor,next,mutant==='early-credit'?0:pending,1],'cancelled'];
  if(a.startsWith('finish:')){
    const [,epoch,ticket]=a.split(':').map(Number);
    if(pending&&ticket===pending&&(epoch===g||mutant==='ignore-epoch'))return [[g,o,0,cursor,next,0,0],cancelled?'drained':'published'];
    if(mutant==='late-publish')return [s,'published'];
  }
  return [s,'denied'];
}
function check(mutant=''){
  const queue=[initial],seen=new Set([initial.join(',')]);let transitions=0,checks=0;
  const invariant=(condition,label)=>{checks++;if(!condition)throw new Error(label);};
  for(let i=0;i<queue.length;i++)for(const action of actions){
    const s=queue[i],[next,outcome]=step(s,action,mutant),[g,o,closed,cursor,serial,pending,cancelled]=next;
    transitions++;
    invariant(g>=1&&g<=2&&o===g,'generation/owner domain');
    invariant(!closed||(!cursor&&!pending&&!cancelled),'closed resource leak');
    invariant(!cursor||cursor===g,'stale cursor generation');
    invariant(serial>=1&&serial<=4&&(!pending||(!closed&&cursor===g&&pending===serial-1)),'pending read without live cursor');
    invariant(!cancelled||pending,'cancel released credit before drain');
    invariant(!['foreign','stale','bad-schema','over-budget'].includes(action)||(outcome==='denied'&&next.join(',')===s.join(',')),'admission changed state');
    invariant(!['published','drained'].includes(outcome)||(action===`finish:${s[0]}:${s[5]}`&&!s[2]&&s[3]===s[0]&&s[5]>0&&((outcome==='drained')===Boolean(s[6]))),'late/duplicate publication');
    invariant(outcome!=='handoff'||(!s[5]&&!cursor&&!pending&&g===s[0]+1),'handoff retained resource');
    invariant(outcome!=='pending'||(!s[5]&&pending===s[4]&&serial===s[4]+1),'ticket reuse');
    if(!seen.has(next.join(','))){seen.add(next.join(','));queue.push(next);}
  }
  return {states:seen.size,transitions,checks};
}
const actual=check();
for(const mutant of ['admit-invalid','retain-cursor','close-leak','late-publish','early-credit','ignore-epoch'])assert.throws(()=>check(mutant),/admission changed state|stale cursor generation|closed resource leak|late\/duplicate publication|cancel released credit/);
console.log('PASS bounded session model',JSON.stringify(actual),'6/6 mutants rejected');
