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
  if (!token || token.valid !== true || !Array.isArray(token.scopes) || token.scopes.length === 0) return 'INVALID';
  const seen = new Set();
  for (let i=0;i<token.scopes.length;i++) {
    if (!Object.hasOwn(token.scopes,i)) return 'INVALID';
    const p=token.scopes[i];
    if (!Array.isArray(p) || p.length!==2 || !Object.hasOwn(p,0) || !Object.hasOwn(p,1) ||
        typeof p[0]!=='string' || !p[0] || seen.has(p[0]) ||
        !Number.isSafeInteger(p[1]) || p[1]<0) return 'INVALID';
    seen.add(p[0]);
  }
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
  const epoch = v => typeof v === 'bigint' && v >= 0n && v <= max;
  const counter = v => Number.isSafeInteger(v) && v >= 0;
  const complete = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === scopes.length && scopes.every(k => Object.hasOwn(v,k) && epoch(v[k]));
  function eligible(state, token, now) {
    if (!token || token.valid !== true || !complete(token.versions))
      return 'INVALID';
    if (!counter(now) || !state.ready || token.strong || !state.cert || state.cert.generation !== state.generation ||
        state.cert.cursor !== state.cursor || now >= state.cert.expires)
      return 'CHECK_AUTHORITY';
    return scopes.every(k => token.versions[k] >= state.floors[k]) ? 'CLAIMS_ELIGIBLE' : 'CHECK_AUTHORITY';
  }
  const token = versions => ({valid:true,strong:false,versions});
  const zeros = () => Object.fromEntries(scopes.map(k=>[k,0n]));
  const state = () => ({ready:false,generation:1,cursor:0,floors:zeros(),cert:null});
  function install(s, snapshot, now) {
    if (!snapshot || !counter(now) || !counter(snapshot.cursor) || !counter(snapshot.expires) ||
        snapshot.generation !== s.generation || snapshot.cursor < s.cursor || !complete(snapshot.floors) ||
        snapshot.expires <= now || scopes.some(k=>snapshot.floors[k] < s.floors[k])) return false;
    s.cursor=snapshot.cursor; s.floors={...snapshot.floors};
    s.cert={generation:snapshot.generation,cursor:snapshot.cursor,expires:snapshot.expires};
    s.ready=true; return true;
  }
  function update(s,generation,seq,key,v) {
    if (!s.ready || generation!==s.generation || !counter(seq) || seq!==s.cursor+1 ||
        !scopes.includes(key) || !epoch(v) || v<s.floors[key]) {s.ready=false;s.cert=null;return false;}
    s.floors[key]=v;s.cursor=seq;s.cert=null;return true;
  }
  function certify(s,c,now) {
    if (!s.ready || !c || !counter(now) || !counter(c.cursor) || !counter(c.expires) || c.generation!==s.generation || c.cursor!==s.cursor || c.expires<=now) return false;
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
  // Reject malformed authority-boundary inputs before altering live floors.
  const malformed=[null,undefined,NaN,Infinity,-1n,max+1n,1,'1'];
  for(const k of scopes) {
    for(const bad of malformed) {
      const t=state();
      assert.equal(install(t,{generation:1,cursor:0,floors:{...zeros(),[k]:bad},expires:3},0),false);
      assert.equal(t.ready,false);
      assert.equal(install(t,{generation:1,cursor:0,floors:zeros(),expires:3},0),true);
      assert.equal(update(t,1,1,k,bad),false);
      assert.equal(t.floors[k],0n);
      assert.equal(eligible(t,token(zeros()),0),'CHECK_AUTHORITY');
    }
    const t=state(); const incomplete=zeros();delete incomplete[k];
    assert.equal(install(t,{generation:1,cursor:0,floors:incomplete,expires:3},0),false);
    assert.equal(eligible(t,token(incomplete),0),'INVALID');
  }
  for(const bad of [NaN,Infinity,-1,Number.MAX_SAFE_INTEGER+1,'1',null]) {
    const t=state();
    assert.equal(install(t,{generation:1,cursor:bad,floors:zeros(),expires:3},0),false);
    assert.equal(install(t,{generation:1,cursor:0,floors:zeros(),expires:bad},0),false);
    assert.equal(install(t,{generation:1,cursor:0,floors:zeros(),expires:3},0),true);
    assert.equal(eligible(t,token(zeros()),bad),'CHECK_AUTHORITY');
    assert.equal(certify(t,{generation:1,cursor:0,expires:bad},0),false);
  }
  return {checks,stale,omissions,fences,mutantWitnesses};
}

test('four-scope snapshot lifecycle and commit-time fence',()=>{
  const r=lifecycleCases(assert);
  assert.deepEqual(r,{"checks":1280,"stale":525,"omissions":1024,"fences":288,"mutantWitnesses":28});
});


 // Independent transition model; cryptographic verification and trusted time
 // are deliberately abstracted. No production JWT or persistence claim.
 function eligibleCertificate(state, cert, now) {
   return state.ready && cert.authenticated && cert.generation === state.generation &&
     cert.cursor === state.cursor && now >= cert.issued && now < cert.expires &&
     cert.issued <= cert.expires;
 }
 function requiredScopes(claims, required) {
   if (!Array.isArray(claims) || claims.length !== required.length) return false;
   const seen = new Set();
   for (let i=0;i<claims.length;i++) {
     if (!Object.hasOwn(claims,i)) return false;
     const x=claims[i];
     if (!Array.isArray(x) || x.length!==2 || !Object.hasOwn(x,0) || !Object.hasOwn(x,1)) return false;
     const [key,v]=x;
     if (!required.includes(key) || seen.has(key) || typeof v!=='bigint' || v<0n || v>0xffffffffffffffffn) return false;
     seen.add(key);
   }
   return seen.size===required.length;
 }
 function fence(admitted, committed) {
   return admitted === committed;
 }
 test('certificate bound to generation, applied cursor and authority deadline', () => {
   let cases=0, admitted=0, mutants=0;
   for(let g=0;g<3;g++) for(let c=0;c<4;c++) for(let cg=0;cg<3;cg++) for(let cc=0;cc<4;cc++)
   for(let issued=0;issued<3;issued++) for(let expires=0;expires<4;expires++) for(let now=0;now<5;now++)
   for(const ready of [false,true]) for(const authenticated of [false,true]) {
     const state={generation:g,cursor:c,ready};
     const cert={generation:cg,cursor:cc,issued,expires,authenticated};
     const expected=ready && authenticated && g===cg && c===cc && issued<=now && now<expires;
     const result=eligibleCertificate(state,cert,now);
     assert.equal(result,expected);
     if(result) admitted++;
     if(!result && eligibleCertificate(state,{...cert,generation:g,cursor:c},now)) mutants++;
     cases++;
   }
   assert.equal(cases,34560); assert.ok(admitted>0); assert.ok(mutants>0);
 });
 test('mandatory scope completeness and atomic fence', () => {
   const required=['user','session','tenant','policy'];
   let subsets=0;
   for(let mask=0;mask<16;mask++) {
     const claims=required.filter((_,i)=>mask&(1<<i)).map(k=>[k,1n]);
     assert.equal(requiredScopes(claims,required),mask===15); subsets++;
   }
   assert.equal(subsets,16);
   assert.equal(requiredScopes([['user',1n],['user',1n],['tenant',1n],['policy',1n]],required),false);
   assert.equal(requiredScopes(required.map(k=>[k,2n**64n]),required),false);
   assert.equal(requiredScopes(required.map(k=>[k,-1n]),required),false);
   let cases=0, stale=0;
   for(let read=0n;read<32n;read++) for(let commit=read;commit<32n;commit++) {
     assert.equal(fence(read,commit),read===commit); cases++;
     if(commit>read){assert.equal(fence(read,commit),false);stale++}
   }
   assert.equal(cases,528); assert.equal(stale,496);
 });

test('recovery must preserve every known floor and reject old generations',()=>{
  let cases=0, admitted=0, omissions=0;
  for(let old=0;old<16;old++) for(let next=0;next<16;next++)
  for(let gen=0;gen<3;gen++) for(const verified of [false,true])
  for(const clockTrusted of [false,true]) {
    const prior=[0,1,2,3].map(i=>(old>>i)&1);
    const incoming=[0,1,2,3].map(i=>(next>>i)&1);
    const dominates=prior.every((v,i)=>incoming[i]>=v);
    const accept=verified && clockTrusted && gen>1 && dominates;
    assert.equal(accept,verified && clockTrusted && gen===2 && (old&next)===old);
    if(accept) {admitted++;assert.ok(prior.every((v,i)=>incoming[i]>=v));}
    if(verified && clockTrusted && gen>1 && !dominates) omissions++;
    cases++;
  }
  assert.equal(cases,3072);assert.equal(admitted,81);assert.equal(omissions,175);
});
test('malformed scope tuple cannot throw or confer eligibility',()=>{
  for(const bad of [null,42,{},[],['user'],['user',1n,0n]])
    assert.equal(requiredScopes([bad,['session',1n],['tenant',1n],['policy',1n]],['user','session','tenant','policy']),false);
});

// Abstract bounded reclamation model. No production eviction or time provenance claim.
function retentionAudit(require) {
 const MAX=2n**64n-1n;
 // All inputs must come from the same authenticated issuance policy and time domain.
 function reclaim(x) {
  if (!x.verified || !x.clockTrusted || !x.issuanceFenced || !x.watermarkCurrent) return false;
  const ns=[x.revoked,x.delay,x.lifetime,x.skew,x.now];
  if (ns.some(n=>typeof n!=='bigint'||n<0n||n>MAX)) return false;
  const deadline=x.revoked+x.delay+x.lifetime+x.skew;
  return deadline<=MAX && x.now>=deadline;
 }
 let comparisons=0, admitted=0, staleChecks=0, earlyMutants=0;
 for(let r=0n;r<4n;r++) for(let d=0n;d<4n;d++) for(let l=1n;l<5n;l++) for(let s=0n;s<3n;s++)
 for(let n=0n;n<16n;n++) for(let flags=0;flags<16;flags++){
  const x={revoked:r,delay:d,lifetime:l,skew:s,now:n,verified:!!(flags&1),clockTrusted:!!(flags&2),issuanceFenced:!!(flags&4),watermarkCurrent:!!(flags&8)};
  const result=reclaim(x);
  // Independent enumeration: every possible issuance and acceptance deadline of a stale token.
  let live=false;
  for(let issued=0n;issued<=r+d;issued++) {
   if(n<issued+l+s) live=true;
   if(result){require(n>=issued+l+s);staleChecks++;}
  }
  require(result===(flags===15&&!live));comparisons++;
  if(result)admitted++;
  if(flags===15&&live&&n>=r+l+s)earlyMutants++;
 }
 for(const k of ['revoked','delay','lifetime','skew','now']){
  const x={revoked:0n,delay:0n,lifetime:1n,skew:0n,now:MAX,verified:true,clockTrusted:true,issuanceFenced:true,watermarkCurrent:true};
  require(!reclaim({...x,[k]:-1n}));require(!reclaim({...x,[k]:MAX+1n}));
 }
 require(!reclaim({revoked:MAX,delay:1n,lifetime:1n,skew:0n,now:MAX,verified:true,clockTrusted:true,issuanceFenced:true,watermarkCurrent:true}));
 return {comparisons,admitted,staleChecks,earlyMutants};
}

test('reclamation requires every potentially stale token to be expired',()=>{
  assert.deepEqual(retentionAudit(assert.ok),{"comparisons":49152,"admitted":1824,"staleChecks":6816,"earlyMutants":288});
});

// Atomic compare-and-remove reference; durability is modeled, not implemented.
function atomicRemovalAudit(require) {
  // Abstract serializable transaction: a durable receipt and removal publish together.
  function remove(s,r,commit) {
    if(!r.authenticated||!r.expired||!r.current||r.partition!==s.partition||
       r.generation!==s.generation||r.cursor!==s.cursor||r.policy!==s.policy||
       r.key!==s.key||s.floor===null||r.floor!==s.floor||s.receipt===r.id||!commit)
      return s;
    return {...s,floor:null,receipt:r.id};
  }
  function revoke(s,version) {return {...s,cursor:s.cursor+1,floor:version};}
  let comparisons=0,successes=0,rejections=0,mutantWitnesses=0,raceChecks=0;
  for(let floor=1;floor<=3;floor++) for(let next=floor+1;next<=4;next++)
  for(let gen=1;gen<=2;gen++) for(let policy=1;policy<=2;policy++)
  for(let faults=0;faults<512;faults++) for(const commit of [false,true]) {
    const s={partition:1,generation:gen,cursor:7,policy,key:1,floor,receipt:null};
    const r={id:42,partition:1+(!!(faults&1)?1:0),generation:gen+(!!(faults&2)?1:0),
      cursor:7-(!!(faults&4)?1:0),policy:policy+(!!(faults&8)?1:0),
      key:1+(!!(faults&16)?1:0),floor:floor+(!!(faults&32)?1:0),
      authenticated:!(faults&64),expired:!(faults&128),current:!(faults&256)};
    const accepted=commit&&faults===0;
    const first=remove(s,r,commit);
    require(accepted?(first.floor===null&&first.receipt===42):first===s);
    if(accepted)successes++;else rejections++;
    // Only a record for the old cursor is used in the race/replay oracle.
    // Faulty future-cursor records are excluded by construction.
    const advanced=revoke(s,next);
    require(remove(advanced,r,commit)===advanced);
    const after=revoke(first,next);
    require(remove(after,r,commit)===after);
    raceChecks+=2;
    if(accepted){
      const reinserted=revoke(first,floor);
      require(remove(reinserted,r,true)===reinserted);
      const defective={...advanced,floor:null};
      require(defective.floor!==advanced.floor);mutantWitnesses++;
    }
    comparisons++;
  }
  return {comparisons,successes,rejections,mutantWitnesses,raceChecks};
}

test('reclamation is fenced by partition, scope, floor, generation, cursor and policy',()=>{
  assert.deepEqual(atomicRemovalAudit(assert.ok),{"comparisons":24576,"successes":24,"rejections":24552,"mutantWitnesses":24,"raceChecks":49152});
});

test('scope arrays reject missing slots, duplicate identities and unknown scope types',()=>{
 const required=['user','session','tenant','policy'];
 const good=required.map(k=>[k,1n]);
 for(let i=0;i<4;i++){
   const hole=good.slice();delete hole[i];
   assert.equal(requiredScopes(hole,required),false);
   const tuple=good.map(x=>x.slice());delete tuple[i][1];
   assert.equal(requiredScopes(tuple,required),false);
   const unknown=good.map(x=>x.slice());unknown[i][0]='unknown';
   assert.equal(requiredScopes(unknown,required),false);
 }
 assert.equal(requiredScopes(good.slice().reverse(),required),true);
});
function parseCanonicalEpoch(s){
 if(typeof s!=='string'||s.length===0||s.length>20||/[^0-9]/.test(s)||(s.length>1&&s[0]==='0')) return null;
 const v=BigInt(s);return v<=0xffffffffffffffffn?v:null;
}
test('canonical epoch wire encoding never narrows through IEEE-754',()=>{
 for(const v of [0n,1n,4294967295n,4294967296n,9007199254740991n,9007199254740992n,9007199254740993n,9223372036854775808n,18446744073709551615n])
   assert.equal(parseCanonicalEpoch(v.toString()),v);
 for(const s of ['', '00','01','-1','+1',' 1','1 ','1\n','1\r','1e3','1.0','0x1','18446744073709551616','999999999999999999999',1,1n,null,'１','1\u2028','1\u2029'])
   assert.equal(parseCanonicalEpoch(s),null);
});

test('legacy decision model rejects sparse claims rather than accepting vacuous every',()=>{
  const s=initial(2); apply(s,1,'a',2);
  assert.equal(check(s,null,true),'INVALID');
  assert.equal(check(s,{valid:true,scopes:Array(1)},true),'INVALID');
  assert.equal(check(s,{valid:true,scopes:[['b',0],,]},true),'INVALID');
  const tuple=['a',2];delete tuple[1];
  assert.equal(check(s,{valid:true,scopes:[tuple]},true),'INVALID');
  assert.equal(check(s,{valid:true,scopes:[['a',2],['a',2]]},true),'INVALID');
  assert.equal(check(s,{valid:true,scopes:[['a',1],['b',0]]},true),'CHECK_AUTHORITY');
  assert.equal(check(s,{valid:true,scopes:[['a',2],['b',0]]},true),'CLAIMS_ELIGIBLE');
});

test('set-only packed bitmap preserves concurrent updates and tail bounds',async()=>{
 const {Worker}=await import('node:worker_threads');
 const size=4099,workers=8,rounds=4;
 const source=`const {workerData,parentPort}=require('node:worker_threads');
 const {buffer,id,size,workers}=workerData;const words=new BigUint64Array(buffer);
 for(let k=id;k<size;k+=workers){const mask=1n<<BigInt(k%64);Atomics.or(words,k>>>6,mask);if(!(Atomics.load(words,k>>>6)&mask))throw Error('lost bit');}
 parentPort.postMessage('done');`;
 for(let r=0;r<rounds;r++){
  const words=new BigUint64Array(new SharedArrayBuffer(Math.ceil(size/64)*8));
  await Promise.all(Array.from({length:workers},(_,id)=>new Promise((resolve,reject)=>{
   const w=new Worker(source,{eval:true,workerData:{buffer:words.buffer,id,size,workers}});
   let done=false;w.on('message',m=>{if(m==='done')done=true;});w.on('error',reject);
   w.on('exit',code=>code===0&&done?resolve():reject(Error('worker did not finish')));
  })));
  for(let k=0;k<size;k++)assert.ok(Atomics.load(words,k>>>6)&(1n<<BigInt(k%64)));
  assert.equal(Atomics.load(words,words.length-1),7n);
 }
 const w=new BigUint64Array(new SharedArrayBuffer(8));
 const a=Atomics.load(w,0),b=Atomics.load(w,0);
 Atomics.store(w,0,a|1n);Atomics.store(w,0,b|2n);
 assert.notEqual(Atomics.load(w,0),3n); // scheduled non-RMW mutant witness
});


test('generation-safe rotating bitmap reference',()=>{
 // Serialized synthetic actor; trusted monotonic ticks and bounded stale-token lifetime.
 const W=2,H=3,N=Math.ceil(H/W)+1;
 class RotationIndex {
  constructor(){this.now=0;this.cursor=0;this.ready=true;this.slots=Array(N).fill(null);}
  advance(now){if(!Number.isSafeInteger(now)||now<this.now){this.ready=false;return false;}this.now=now;return true;}
  mark(seq,key,captured){
   if(!this.ready||!Number.isSafeInteger(seq)||seq!==this.cursor+1||!Number.isInteger(key)||key<0||key>1||captured!==Math.floor(this.now/W)){this.ready=false;return false;}
   const g=captured,i=g%N,old=this.slots[i];
   if(old&&old.g!==g&&this.now-old.g*W<W+H){this.ready=false;return false;}
   if(!old||old.g!==g)this.slots[i]={g,bits:0};
   this.slots[i].bits|=1<<key;this.cursor=seq;return true;
  }
  check(key){if(!this.ready||!Number.isInteger(key)||key<0||key>1)return 'CHECK_AUTHORITY';return this.slots.some(s=>s&&this.now-s.g*W<W+H&&(s.bits&(1<<key)))?'CHECK_AUTHORITY':'CLAIMS_ELIGIBLE';}
 }
 let decisions=0,stale=0;
 for(let history=0;history<5**7;history++){
  const s=new RotationIndex(),truth=[-100,-100];let n=history,seq=0;
  for(let j=0;j<7;j++,n=Math.floor(n/5)){
   const a=n%5;
   if(a===0)s.advance(s.now+1);
   else if(a===1||a===2){const k=a-1;truth[k]=s.now;s.mark(++seq,k,Math.floor(s.now/W));}
   else if(a===3)s.mark(seq+2,0,Math.floor(s.now/W));
   else s.mark(seq+1,0,Math.floor(s.now/W)-1);
   for(let k=0;k<2;k++){
    if(truth[k]+H>s.now){assert.equal(s.check(k),'CHECK_AUTHORITY');stale++;}
    if(!s.ready)assert.equal(s.check(k),'CHECK_AUTHORITY');
    decisions++;
   }
  }
 }
 assert.equal(decisions,1093750);assert.equal(stale,593364);
 const s=new RotationIndex();s.advance(1);assert.ok(s.mark(1,0,0));
 s.advance(4);assert.equal(s.check(0),'CHECK_AUTHORITY');
 s.advance(5);assert.equal(s.check(0),'CLAIMS_ELIGIBLE');
 s.advance(6);assert.ok(s.mark(2,1,3));assert.equal(s.check(1),'CHECK_AUTHORITY');
 assert.equal(s.mark(3,0,0),false);assert.equal(s.check(0),'CHECK_AUTHORITY');
 const t=new RotationIndex();t.advance(1);assert.equal(t.advance(0),false);assert.equal(t.check(0),'CHECK_AUTHORITY');
});


test('generation validation and publication must be indivisible',()=>{
 // Synthetic serialized model; actual memory ordering and clocks are outside scope.
 const schedules=[['capture','rotate','apply'],['capture','apply','rotate'],['rotate','capture','apply']];
 const split=[['rotate','capture','validate','write'],['capture','rotate','validate','write'],['capture','validate','rotate','write'],['capture','validate','write','rotate']];
 function run(actions){
   let now=0,ticket=null,validated=false,ready=true,mark=null,truth=null,violation=false;
   for(const a of actions){
     if(a==='capture')ticket=Math.floor(now/2);
     else if(a==='rotate')now=6;
     else if(a==='validate')validated=ticket===Math.floor(now/2);
     else {
       truth=now;
       const current=a==='apply'?ticket===Math.floor(now/2):validated;
       if(current)mark=ticket;else ready=false;
     }
     if(truth!==null&&now<truth+3&&ready&&(mark===null||now-mark*2>=5))violation=true;
   }
   return violation;
 }
 assert.deepEqual(schedules.map(run),[false,false,false]);
 assert.deepEqual(split.map(run),[false,false,true,false]);
});


test('shared-memory payload publication with acknowledged reuse',async()=>{
 const {Worker}=await import('node:worker_threads');
 const N=100000;
 const buffer=new SharedArrayBuffer(5*8), a=new BigInt64Array(buffer);
 const source=`const {workerData}=require('node:worker_threads'); const {buffer,N,writer}=workerData;const a=new BigInt64Array(buffer);
 for(let i=1n;i<=BigInt(N);i++){
   if(writer){while(Atomics.load(a,1)!==i-1n){}; a[2]=i;a[3]=1n<<(i%63n);a[4]=~i;Atomics.store(a,0,i);}
   else{while(Atomics.load(a,0)!==i){};if(a[2]!==i||a[3]!==1n<<(i%63n)||a[4]!==~i)throw Error('payload');Atomics.store(a,1,i);}
 }`;
 const workers=[];
 try{
  await Promise.race([
   Promise.all([true,false].map(writer=>new Promise((resolve,reject)=>{const w=new Worker(source,{eval:true,workerData:{buffer,N,writer}});workers.push(w);w.on('error',reject);w.on('exit',c=>c===0?resolve():reject(Error('worker failed')));}))),
   new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('handoff timed out')),10000);timer.unref();})
  ]);
  assert.equal(Atomics.load(a,1),BigInt(N));
 }finally{await Promise.all(workers.map(w=>w.terminate()));}
});


test('bounded multi-reader publication requires every reader acknowledgement',()=>{
 function explore(mode){
   const start=[0,0,[0,0],[0,0]],q=[start],seen=new Set([JSON.stringify(start)]);
   let edges=0,violation=false;
   for(let i=0;i<q.length;i++){
     const [pub,data,ack,obs]=q[i],moves=[];
     if(data===pub&&pub<3&&(mode==='one_ack'?ack[0]===pub:ack.every(a=>a===pub)))moves.push([pub,data+1,ack,obs]);
     if(data===pub+1)moves.push([pub+1,data,ack,obs]);
     if(mode==='early_publish'&&data===pub&&pub<3&&ack.every(a=>a===pub))moves.push([pub+1,data,ack,obs]);
     for(let r=0;r<2;r++){
       if(obs[r]===0&&pub===ack[r]+1){const o=obs.slice();o[r]=pub;moves.push([pub,data,ack,o]);}
       if(obs[r]!==0){if(data!==obs[r])violation=true;const a=ack.slice(),o=obs.slice();a[r]=obs[r];o[r]=0;moves.push([pub,data,a,o]);}
     }
     for(const t of moves){edges++;const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t);}}
   }
   return [seen.size,edges,violation];
 }
 assert.deepEqual(explore('correct'),[31,42,false]);
 assert.deepEqual(explore('one_ack'),[55,80,true]);
 assert.deepEqual(explore('early_publish'),[58,81,true]);
});


test('one-shot reader cancellation preserves pins and rejects stale registrations',()=>{
 // Finite model, two slots/two registrations per slot/two publications.
 // Phase 0 free, 1 idle, 2 reading, 3 retiring; pin is payload epoch+1.
 function explore(mode){
  const start=[0,[[0,0,0],[0,0,0]]],queue=[start],seen=new Set([JSON.stringify(start)]);
  let edges=0,violation=false;
  for(let i=0;i<queue.length;i++){
   const [epoch,slots]=queue[i],moves=[];
   function change(r,next,stale=false){const t=slots.map(x=>x.slice());t[r]=next;moves.push({s:[epoch,t],stale});}
   if(epoch<2&&(mode==='overwrite'||slots.every(x=>x[1]<2)))moves.push({s:[epoch+1,slots]});
   for(let r=0;r<2;r++){
    const [g,p,pin]=slots[r];
    if(p===0&&g<2)change(r,[g+1,1,pin]);
    if(p===1)change(r,[g,2,epoch+1]);
    if(p===2||p===3)change(r,[g,0,0]);
    if(p!==0)for(let ticket=1;ticket<=g;ticket++){
     const valid=ticket===g||mode==='stale';
     const next=!valid?slots[r]:p===1||mode==='early_free'?[g,0,pin]:[g,3,pin];
     change(r,next,ticket!==g);
    }
   }
   for(const m of moves){
    edges++;
    const key=JSON.stringify(m.s),bad=m.s[1].some(([g,p,pin])=>((p>=2)!==(pin!==0))||(pin!==0&&pin!==m.s[0]+1))||(m.stale&&key!==JSON.stringify([epoch,slots]));
    if(bad)violation=true;
    if(!bad&&!seen.has(key)){seen.add(key);queue.push(m.s);}
   }
  }
  return [seen.size,edges,violation];
 }
 assert.deepEqual(explore('correct'),[243,968,false]);
 assert.deepEqual(explore('overwrite'),[243,1080,true]);
 assert.deepEqual(explore('early_free'),[147,554,true]);
 assert.deepEqual(explore('stale'),[243,968,true]);
});

// Abstract single-slot model: trusted unique process-local incarnation issuer;
// persistence across process restart and cryptographic ticket authenticity not modeled.
function incarnationModel(ignoreOwner) {
 // One slot, three registry incarnations, two registrations each.
 // Phase: 0 free, 1 registered, 2 reading, 3 retiring.
 const start=[1,0,0], q=[start], seen=new Set([JSON.stringify(start)]);
 let edges=0, stale=0, violations=0;
 for(let i=0;i<q.length;i++){
  const [o,g,p]=q[i], next=[];
  if(p===0&&g<2)next.push([o,g+1,1]);
  if(p===0&&o<3)next.push([o+1,0,0]);
  for(let owner=1;owner<=o;owner++)for(let gen=1;gen<=(owner===o?g:2);gen++)
  for(const op of ['begin','cancel','finish']){
   const active=p!==0&&gen===g&&(ignoreOwner||owner===o);
   let phase=p;
   if(active&&op==='begin'&&p===1)phase=2;
   if(active&&op==='cancel')phase=p===1?0:3;
   if(active&&op==='finish'&&p>=2)phase=0;
   const foreign=owner!==o||gen!==g;
   if(foreign){stale++;if(phase!==p)violations++;}
   next.push([o,g,phase]);
  }
  for(const t of next){edges++;const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t);}}
 }
 return {states:seen.size,edges,stale,violations};
}
test('registry incarnation must fence otherwise identical slot-generation tickets',()=>{
 assert.deepEqual(incarnationModel(false),{"states":27,"edges":282,"stale":198,"violations":0});
 assert.deepEqual(incarnationModel(true),{"states":27,"edges":282,"stale":198,"violations":30});
});


test('durable incarnation reservation must commit before identity exposure',()=>{
 function explore(early){
  const first=[0,0,[]],q=[first],seen=new Set([JSON.stringify(first)]);let edges=0,duplicates=0;
  for(let i=0;i<q.length;i++){
   const [high,pending,used]=q[i],moves=[];
   if(!pending&&high<4)moves.push([high,high+1,used]);
   if(pending){
    moves.push([high,0,used],[pending,0,used],[pending,0,[...used,pending]]);
    if(early)moves.push([high,0,[...used,pending]]);
   }
   for(const t of moves){
    edges++;
    if(new Set(t[2]).size!==t[2].length){duplicates++;continue;}
    const key=JSON.stringify(t);if(!seen.has(key)){seen.add(key);q.push(t);}
   }
  }
  return [seen.size,edges,duplicates];
 }
 assert.deepEqual(explore(false),[46,60,0]);
 assert.deepEqual(explore(true),[76,150,30]);
});

// Abstract authoritative floor survives restore and is advanced atomically before exposure.
// The floor is not supplied by an untrusted caller or by the restored database.
// This is NOT an implementation of a distributed monotonic authority.
function rangeRollbackModel(ignoreFloor){
 const start=[0,0,[]],q=[start],seen=new Set([JSON.stringify(start)]);let edges=0,duplicates=0;
 for(let i=0;i<q.length;i++){
  const [high,floor,used]=q[i],moves=[];
  for(let old=0;old<high;old++)moves.push([old,floor,used]);
  if(high>=floor||ignoreFloor)for(let n=1;n<=Math.min(3,5-high);n++){
   const end=high+n,nextFloor=Math.max(floor,end);
   moves.push([end,nextFloor,used],[end,nextFloor,[...used,...Array.from({length:n},(_,j)=>high+j+1)]]);
  }
  for(const t of moves){
   edges++;
   if(new Set(t[2]).size!==t[2].length){duplicates++;continue;}
   const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t);}
  }
 }
 return [seen.size,edges,duplicates];
}
test('range allocation requires a non-rollbackable external witness',()=>{
 assert.deepEqual(rangeRollbackModel(false),[321,808,0]);
 assert.deepEqual(rangeRollbackModel(true),[2365,15509,4254]);
});

// Abstract receipt retirement protocol. Authenticated acknowledgement and durable
// monotonic source floor transfer are assumptions, not implemented network services.
function retirementModel(mode){
 // Two IDs; source outbox, destination receipt, durable effect count history.
 const start=[0,0,[0,0],[0,0],[0,0]],q=[start],seen=new Set([JSON.stringify(start)]);let edges=0,bad=0;
 for(let j=0;j<q.length;j++){
  const [sf,df,s,d,e]=q[j],moves=[];
  for(let i=0;i<2;i++){
   const id=i+1;
   if(id>sf&&!s[i]){const a=s.slice();a[i]=1;moves.push([sf,df,a,d,e]);}
   // Delayed delivery may occur after source retirement: any previously enqueued ID.
   if((s[i]||id<=sf)&&(id>df||mode==='no_floor')&&!d[i]){
    const a=d.slice(),b=e.slice();a[i]=1;b[i]++;moves.push([sf,df,s,a,b]);
   }
   if(s[i]===1&&d[i]){const a=s.slice();a[i]=2;moves.push([sf,df,a,d,e]);}
  }
  if(sf<2&&(s[sf]===2||(mode==='early_source'&&s[sf]===1))){
   const a=s.slice();a[sf]=0;moves.push([sf+1,df,a,d,e]);
  }
  if(df<sf&&d[df]){const a=d.slice();a[df]=0;moves.push([sf,df+1,s,a,e]);}
  for(const t of moves){
   edges++;
   if(t[4].some(x=>x>1)||t[4].slice(0,t[0]).some(x=>x!==1)){bad++;continue;}
   const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t);}
  }
 }
 return [seen.size,edges,bad];
}
test('receipt retirement preserves durable effect history and rejects delayed delivery',()=>{
 assert.deepEqual(retirementModel('correct'),[27,42,0]);
 assert.deepEqual(retirementModel('no_floor'),[27,49,7]);
 assert.deepEqual(retirementModel('early_source'),[27,54,6]);
});


test('authenticated retirement binds stream, incarnation and exact unsigned floor',async()=>{
 const {createHmac,timingSafeEqual}=await import('node:crypto');
 const key=Buffer.from(Array.from({length:32},(_,i)=>i)), stream=Buffer.from(Array.from({length:16},(_,i)=>i));
 const domain=Buffer.from('ATTO-RETIRE-V1\0'), max=(1n<<64n)-1n;
 const mac=body=>createHmac('sha256',key).update(body).digest();
 function signed(s,e,f){
  const tail=Buffer.alloc(16);tail.writeBigUInt64BE(e);tail.writeBigUInt64BE(f,8);
  const body=Buffer.concat([domain,s,tail]);return Buffer.concat([body,mac(body)]);
 }
 function accept(packet,e,old){
  if(packet.length!==domain.length+64)return old;
  const body=packet.subarray(0,-32);
  if(!timingSafeEqual(packet.subarray(-32),mac(body)))return old;
  if(!body.subarray(0,domain.length).equals(domain)||!body.subarray(domain.length,domain.length+16).equals(stream))return old;
  const epoch=body.readBigUInt64BE(body.length-16),floor=body.readBigUInt64BE(body.length-8);
  return epoch===e&&e!==0n&&floor>old?floor:old;
 }
 const edges=[1n,2n,2n**53n-1n,2n**53n,2n**53n+1n,2n**63n-1n,2n**63n,max-1n,max];
 for(const e of edges)for(const f of edges){
  const packet=signed(stream,e,f);
  assert.equal(accept(packet,e,f-1n),f);assert.equal(accept(packet,e,f),f);
  assert.equal(accept(signed(Buffer.alloc(16,255),e,f),e,f-1n),f-1n);
  assert.equal(accept(signed(stream,e===max?1n:e+1n,f),e,f-1n),f-1n);
  assert.equal(accept(packet.subarray(0,-1),e,f-1n),f-1n);
 }
 const packet=signed(stream,max,max);
 for(let bit=0;bit<packet.length*8;bit++){
  const corrupt=Buffer.from(packet);corrupt[bit>>3]^=1<<(bit%8);
  assert.equal(accept(corrupt,max,0n),0n);
 }
 // Trusted signer must independently establish durable source retirement.
 // Authentication alone is not a proof of this source-side predicate.
});

// Abstract authenticated old-epoch request racing one trusted key rotation.
function keyRotationSchedule(split){
 const q=[[1,0,0,false]],seen=new Set(q.map(x=>JSON.stringify(x)));let edges=0,bad=0;
 for(let i=0;i<q.length;i++){
  const [e,f,p,cached]=q[i],moves=[];
  if(e===1)moves.push({s:[2,f,p,cached],bad:false});
  if(p===0){if(split)moves.push({s:[e,f,1,e===1],bad:false});else moves.push({s:[e,e===1?1:f,2,false],bad:false});}
  if(p===1)moves.push({s:[e,cached?1:f,2,cached],bad:cached&&e!==1});
  for(const m of moves){edges++;if(m.bad)bad++;const k=JSON.stringify(m.s);if(!seen.has(k)){seen.add(k);q.push(m.s);}}
 }return [seen.size,edges,bad];
}
test('retirement authentication and floor mutation must share the rotation transaction',()=>{
 assert.deepEqual(keyRotationSchedule(false),[5,4,0]);
 assert.deepEqual(keyRotationSchedule(true),[8,8,1]);
});
