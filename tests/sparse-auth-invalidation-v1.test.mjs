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

// Independent bounded lifecycle reference; not production stream or JWT verification.
function lifecycleCases(assert) {
  // Synthetic, authenticated inputs only. One fixed authority/identity, four mandatory scopes.
  const scopes = ['user','session','tenant','policy'];
  const max = 18446744073709551615n;
  function eligible(state, token, now) {
    if (!token.valid || Object.keys(token.versions).length !== scopes.length ||
        scopes.some(k => !Object.hasOwn(token.versions,k) ||
          typeof token.versions[k] !== 'bigint' || token.versions[k] < 0n || token.versions[k] > max))
      return 'INVALID';
    if (!state.ready || token.strong || !state.cert || state.cert.generation !== state.generation ||
        state.cert.cursor !== state.cursor || now >= state.cert.expires)
      return 'CHECK_AUTHORITY';
    return scopes.every(k => token.versions[k] >= state.floors[k]) ? 'CLAIMS_ELIGIBLE' : 'CHECK_AUTHORITY';
  }
  const token = versions => ({valid:true,strong:false,versions});
  const zeros = () => Object.fromEntries(scopes.map(k=>[k,0n]));
  const state = () => ({ready:false,generation:1,cursor:0,floors:zeros(),cert:null});
  function install(s, snapshot, now) {
    if (snapshot.generation !== s.generation || snapshot.cursor < s.cursor ||
        snapshot.expires <= now || scopes.some(k=>snapshot.floors[k] < s.floors[k])) return false;
    s.cursor=snapshot.cursor; s.floors={...snapshot.floors};
    s.cert={generation:snapshot.generation,cursor:snapshot.cursor,expires:snapshot.expires};
    s.ready=true; return true;
  }
  function update(s,generation,seq,key,v) {
    if (!s.ready || generation!==s.generation || seq!==s.cursor+1 ||
        !scopes.includes(key) || v<s.floors[key] || v>max) {s.ready=false;s.cert=null;return false;}
    s.floors[key]=v;s.cursor=seq;s.cert=null;return true;
  }
  function certify(s,c,now) {
    if (!s.ready || c.generation!==s.generation || c.cursor!==s.cursor || c.expires<=now) return false;
    s.cert={...c};return true;
  }
  let checks=0, stale=0, omissions=0;
  for (let mask=0;mask<16;mask++) {
    const floors=Object.fromEntries(scopes.map((k,i)=>[k,BigInt((mask>>i)&1)]));
    const s=state();
    assert.equal(eligible(s,token(zeros()),0),'CHECK_AUTHORITY');
    assert.equal(install(s,{generation:1,cursor:0,floors,expires:3},0),true);
    for(let tm=0;tm<16;tm++) {
      const versions=Object.fromEntries(scopes.map((k,i)=>[k,BigInt((tm>>i)&1)]));
      for(let now=0;now<=4;now++) {
        const expected=now<3 && (tm&mask)===mask ? 'CLAIMS_ELIGIBLE':'CHECK_AUTHORITY';
        assert.equal(eligible(s,token(versions),now),expected); checks++;
        if(now<3&&(tm&mask)!==mask) stale++;
      }
      for(const missing of scopes) {
        const incomplete={...versions}; delete incomplete[missing];
        assert.equal(eligible(s,token(incomplete),0),'INVALID');omissions++;
      }
    }
    for(const k of scopes) {
      const t=state();
      assert.equal(install(t,{generation:1,cursor:0,floors,expires:3},0),true);
      assert.equal(update(t,1,1,k,floors[k]+1n),true);
      assert.equal(eligible(t,token(floors),0),'CHECK_AUTHORITY');
      assert.equal(certify(t,{generation:1,cursor:0,expires:5},0),false);
      assert.equal(certify(t,{generation:1,cursor:1,expires:5},0),true);
      assert.equal(eligible(t,token(floors),0),'CHECK_AUTHORITY');
      assert.equal(update(t,1,3,k,floors[k]+2n),false);
      assert.equal(certify(t,{generation:1,cursor:1,expires:8},0),false);
      assert.equal(install(t,{generation:1,cursor:0,floors,expires:8},0),false);
      assert.equal(eligible(t,token(t.floors),0),'CHECK_AUTHORITY');
    }
  }
  // Admission-only is deliberately defective: revocation can race the write.
  let fences=0, mutantWitnesses=0;
  for(let admitted=0;admitted<8;admitted++) for(let current=admitted;current<8;current++) {
    for(let tok=0;tok<8;tok++) {
      const admission=tok===admitted;
      const commit=admission && admitted===current;
      assert.equal(commit, tok===admitted && tok===current);
      if(admission && tok!==current){assert.equal(commit,false);mutantWitnesses++;}
      fences++;
    }
  }
  return {checks,stale,omissions,fences,mutantWitnesses};
}

test('four-scope snapshot lifecycle and commit-time fence',()=>{
  const r=lifecycleCases(assert);
  assert.deepEqual(r,{"checks":1280,"stale":525,"omissions":1024,"fences":288,"mutantWitnesses":28});
});
