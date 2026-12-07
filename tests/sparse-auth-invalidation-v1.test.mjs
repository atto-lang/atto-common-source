import test from 'node:test';
import assert from 'node:assert/strict';

// Host reference model only: authentication, clock and watermark are abstract inputs.
function initial(capacity) { return {capacity, cursor:0, ready:true, entries:new Map()}; }
function apply(s, seq, key, version) {
  if (!s.ready || seq !== s.cursor+1 || !Number.isSafeInteger(version) || version<0 ||
      version < (s.entries.get(key) ?? 0) ||
      (!s.entries.has(key) && s.entries.size >= s.capacity)) {
    s.ready=false; return;
  }
  s.entries.set(key,version); s.cursor=seq;
}
function check(s, token, fresh=false) {
  if (token.valid !== true || !Array.isArray(token.scopes) || token.scopes.length === 0 || token.scopes.some(p => !Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || !p[0] || !Number.isSafeInteger(p[1]) || p[1] < 0)) return 'INVALID';
  if (!s.ready || fresh !== true || token.strong) return 'CHECK_AUTHORITY';
  return token.scopes.every(([k,v])=>v >= (s.entries.get(k) ?? 0))
    ? 'CLAIMS_ELIGIBLE' : 'CHECK_AUTHORITY';
}
const token=(key,v)=>({valid:true,scopes:[[key,v]]});
test('exhaustive ordered, missing and capacity-limited event histories',()=>{
  let cases=0;
  for(let cap=0;cap<=3;cap++)
  for(let a=0;a<6;a++) for(let b=0;b<6;b++) for(let c=0;c<6;c++) {
    const s=initial(cap), truth=new Map();
    for(const [i,x] of [a,b,c].entries()) {
      const key='tenant:'+x%2, v=i+1;
      truth.set(key,v);
      if(x<4) apply(s,i+1,key,v);
      else s.ready=false; // abstract detected gap or expired certificate
      for(const k of ['tenant:0','tenant:1']) for(let tv=0;tv<=3;tv++) {
        if(check(s,token(k,tv),true)==='CLAIMS_ELIGIBLE')
          assert.ok(tv >= (truth.get(k)??0));
        cases++;
      }
    }
  }
  assert.equal(cases,20736);
});
test('refresh does not clear other devices; tenant scopes remain distinct',()=>{
  const s=initial(2); apply(s,1,'a:user:1',2);
  assert.equal(check(s,token('a:user:1',2),true),'CLAIMS_ELIGIBLE');
  assert.equal(check(s,token('a:user:1',1),true),'CHECK_AUTHORITY');
  assert.equal(check(s,token('b:user:1',1),true),'CLAIMS_ELIGIBLE');
});
test('gap, capacity, rollback, freshness, invalid token and strong mode',()=>{
  for(const fault of ['gap','capacity','rollback']) {
    const s=initial(1); apply(s,1,'a',2);
    if(fault==='gap') apply(s,3,'a',3);
    if(fault==='capacity') apply(s,2,'b',3);
    if(fault==='rollback') apply(s,2,'a',1);
    assert.equal(check(s,token('a',0),true),'CHECK_AUTHORITY');
  }
  const s=initial(1);
  assert.equal(check(s,token('a',0),false),'CHECK_AUTHORITY');
  assert.equal(check(s,{valid:false}),'INVALID');
  assert.equal(check(s,{...token('a',0),strong:true},true),'CHECK_AUTHORITY');
});

test('malformed or missing scope and absent freshness fail closed',()=>{
 const s=initial(1);
 for(const scopes of [[],undefined,[['a',Infinity]],[['a',-1]],[['a',NaN]],[['a','2']]]) assert.equal(check(s,{valid:true,scopes},true),'INVALID');
 assert.equal(check(s,token('a',0)),'CHECK_AUTHORITY');
});

test('negative controls detect defective authorization decisions',()=>{
 const cases=[
  {name:'ignore revocation', setup:s=>apply(s,1,'a',2), t:token('a',1), fresh:true},
  {name:'ignore gap', setup:s=>apply(s,2,'a',2), t:token('a',0), fresh:true},
  {name:'ignore freshness', setup:s=>{}, t:token('a',0), fresh:false},
  {name:'evict on exhaustion', setup:s=>{apply(s,1,'a',2);apply(s,2,'b',2)}, t:token('a',0), fresh:true},
 ];
 for(const c of cases){
  const s=initial(1); c.setup(s);
  const expected='CHECK_AUTHORITY';
  assert.equal(check(s,c.t,c.fresh),expected,c.name);
  const defective=()=> 'CLAIMS_ELIGIBLE';
  assert.throws(()=>assert.equal(defective(),expected),{code:'ERR_ASSERTION'},c.name);
 }
});
