import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Host oracle: one trusted partition, provisioned key schedule, no guest API.
const MAX=(1n<<64n)-1n;
const domain=Buffer.from('atto.auth.event.v1\0','ascii');
const names=['issuer','tenant','generation','cursor','kind','subject','version'];
const u64=x=>typeof x==='bigint'&&x>=0n&&x<=MAX;
function enc(x){if(!u64(x))throw new RangeError('u64');const b=Buffer.alloc(8);b.writeBigUInt64BE(x);return b;}
const dec=x=>Buffer.from(x).readBigUInt64BE();
function frame(e){return Buffer.concat([domain,...names.map(k=>enc(e[k]))]);}
const mac=(key,bytes)=>createHmac('sha256',key).update(bytes).digest();
function authenticated(bytes,tag,keys,issuer,tenant){
  if(!Buffer.isBuffer(bytes)||bytes.length!==domain.length+56||!Buffer.isBuffer(tag)||tag.length!==32)return null;
  const b=Buffer.from(bytes), t=Buffer.from(tag);
  if(!b.subarray(0,domain.length).equals(domain))return null;
  const e=Object.fromEntries(names.map((k,i)=>[k,b.readBigUInt64BE(domain.length+8*i)]));
  if(e.issuer!==issuer||e.tenant!==tenant||e.kind>3n||(e.kind===2n&&e.subject!==tenant))return null;
  // Exactly one key for a trusted, non-overlapping generation/cursor interval.
  const k=keys.filter(k=>k.generation===e.generation&&e.cursor>=k.first&&e.cursor<=k.last);
  if(k.length!==1||!Buffer.isBuffer(k[0].secret)||k[0].secret.length!==32)return null;
  return timingSafeEqual(mac(k[0].secret,b),t)?e:null;
}
function apply(db,bytes,tag,keys,capacity){
  db.exec('BEGIN IMMEDIATE');
  try {
    const s=db.prepare('SELECT * FROM stream').get();
    const e=authenticated(bytes,tag,keys,dec(s.issuer),dec(s.tenant));
    const reject=()=>{db.exec('UPDATE stream SET ready=0; COMMIT');return false;};
    if(!s.ready||!e||e.generation!==dec(s.generation)||dec(s.cursor)===MAX||e.cursor!==dec(s.cursor)+1n)return reject();
    const k=Number(e.kind), subject=enc(e.subject);
    const row=db.prepare('SELECT version FROM floors WHERE kind=? AND subject=?').get(k,subject);
    if(row?e.version<dec(row.version):db.prepare('SELECT count(*) AS n FROM floors').get().n>=capacity)return reject();
    db.prepare('INSERT INTO floors VALUES(?,?,?) ON CONFLICT(kind,subject) DO UPDATE SET version=excluded.version').run(k,subject,enc(e.version));
    db.prepare('UPDATE stream SET cursor=?,ready=?').run(enc(e.cursor),Number(e.cursor<MAX));
    db.exec('COMMIT');return true;
  } catch(e){db.exec('ROLLBACK');throw e;}
}
function fixture(fn){
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE stream(issuer BLOB,tenant BLOB,generation BLOB,cursor BLOB,ready INTEGER) STRICT; CREATE TABLE floors(kind INTEGER,subject BLOB,version BLOB,PRIMARY KEY(kind,subject)) STRICT');
    db.prepare('INSERT INTO stream VALUES(?,?,?,?,1)').run(enc(1n),enc(2n),enc(3n),enc(0n));fn(db);
  }finally{db.close();}
}
const a=Buffer.alloc(32,0x42), b=Buffer.alloc(32,0x24);
const keys=[{generation:3n,first:1n,last:2n,secret:a},{generation:3n,first:3n,last:MAX,secret:b}];
const event=(cursor,version=cursor,kind=0n,subject=7n)=>({issuer:1n,tenant:2n,generation:3n,cursor,kind,subject,version});
const send=(db,e,key,capacity=4,schedule=keys)=>{const f=frame(e);return apply(db,f,mac(key,f),schedule,capacity);};
const state=db=>{const s=db.prepare('SELECT cursor,ready FROM stream').get();return [dec(s.cursor),s.ready];};
test('authenticated ordered transition and scheduled key cutover',()=>fixture(db=>{
  assert.equal(send(db,event(1n),a),true);assert.equal(send(db,event(2n),a),true);assert.equal(send(db,event(3n,MAX),b),true);
  assert.deepEqual(state(db),[3n,1]);assert.equal(dec(db.prepare('SELECT version FROM floors').get().version),MAX);
  assert.equal(send(db,event(4n,MAX),a),false);assert.deepEqual(state(db),[3n,0]);
  assert.equal(send(db,event(4n,MAX),b),false);assert.deepEqual(state(db),[3n,0]);
}));
test('authenticated but invalid transition never publishes a floor or cursor',()=>{
  const variants=[{e:event(2n),key:a},{e:{...event(1n),tenant:9n},key:a},{e:{...event(1n),issuer:9n},key:a},{e:{...event(1n),generation:4n},key:a},{e:event(1n,1n,4n),key:a},{e:event(1n,1n,2n,99n),key:a},{e:event(1n),key:b},{e:event(1n),key:a,schedule:[...keys,keys[0]]}];
  for(const v of variants)fixture(db=>{assert.equal(send(db,v.e,v.key,4,v.schedule??keys),false);assert.deepEqual(state(db),[0n,0]);assert.equal(db.prepare('SELECT count(*) AS n FROM floors').get().n,0);});
  console.log('AUTH_STREAM_INVALID_TRANSITIONS='+variants.length);
});
test('replay, rollback, capacity, and exhausted cursor fail closed',()=>{
  for(const e of [event(1n,2n),event(2n,1n),event(2n,2n,1n)])fixture(db=>{
    assert.equal(send(db,event(1n,2n),a,1),true);assert.equal(send(db,e,a,1),false);assert.deepEqual(state(db),[1n,0]);assert.equal(dec(db.prepare('SELECT version FROM floors').get().version),2n);
  });
  fixture(db=>{db.prepare('UPDATE stream SET cursor=?').run(enc(MAX-1n));assert.equal(send(db,event(MAX),b),true);assert.deepEqual(state(db),[MAX,0]);assert.equal(send(db,event(0n),a),false);});
});

test('tenant scope binds the actual partition tenant',()=>fixture(db=>{
  assert.equal(send(db,event(1n,1n,2n,2n),a),true);
  assert.equal(dec(db.prepare('SELECT subject FROM floors WHERE kind=2').get().subject),2n);
  assert.deepEqual(state(db),[1n,1]);
}));
