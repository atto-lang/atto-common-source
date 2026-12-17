import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Strict cutover reference. Trusted authority registry, immutable key handles, no grace period.
const MAX=(1n<<64n)-1n;
const bytes=n=>{if(typeof n!=='bigint'||n<0n||n>MAX)throw new RangeError('u64');const b=Buffer.alloc(8);b.writeBigUInt64BE(n);return b;};
const fields=['issuer','partition','generation','epoch','nonce','expires'];
const keyA=Buffer.alloc(32,1),keyB=Buffer.alloc(32,2);
const frame=r=>Buffer.concat([Buffer.from('atto.auth.rotation.v1\0'),...fields.map(k=>bytes(r[k]))]);
const mac=(key,r)=>createHmac('sha256',key).update(frame(r)).digest();
// Epoch deliberately excluded from replay identity: changing signing key does not reset nonce space.
const identity=r=>Buffer.concat(['issuer','partition','generation','nonce'].map(k=>bytes(r[k])));
const r={issuer:1n,partition:2n,generation:3n,epoch:4n,nonce:5n,expires:20n};
function open(path){const db=new DatabaseSync(path);db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');return db;}
function tx(db,f){db.exec('BEGIN IMMEDIATE');try{const ok=f();db.exec(ok?'COMMIT':'ROLLBACK');return ok;}catch(e){db.exec('ROLLBACK');throw e;}}
function rotate(db,scope,next,authenticated){
  if(authenticated!==true)return false;
  return tx(db,()=>db.prepare('UPDATE registry SET epoch=? WHERE issuer=? AND partition=? AND generation=? AND epoch<?').run(bytes(next),bytes(scope.issuer),bytes(scope.partition),bytes(scope.generation),bytes(next)).changes===1);
}
function consume(db,r,tag,keys,now){
  try{return tx(db,()=>{
    const current=db.prepare('SELECT epoch FROM registry WHERE issuer=? AND partition=? AND generation=?').get(bytes(r.issuer),bytes(r.partition),bytes(r.generation));
    if(!current||!Buffer.from(current.epoch).equals(bytes(r.epoch))||now>=r.expires||now<0n)return false;
    const key=keys.get(r.epoch);if(!key||!Buffer.isBuffer(tag)||tag.length!==32||!timingSafeEqual(mac(key,r),tag))return false;
    if(db.prepare('INSERT OR IGNORE INTO consumed VALUES(?)').run(identity(r)).changes!==1)return false;
    db.exec('INSERT INTO effects DEFAULT VALUES');return true;
  });}catch(e){if(e instanceof RangeError||e instanceof TypeError)return false;throw e;}
}
const keys=new Map([[4n,keyA],[5n,keyB]]);
const count=db=>db.prepare('SELECT count(*) AS n FROM effects').get().n;
function fixture(f){const dir=mkdtempSync(join(tmpdir(),'auth-rotation-')),path=join(dir,'db');let db=open(path);try{
  db.exec('CREATE TABLE registry(issuer BLOB,partition BLOB,generation BLOB,epoch BLOB,PRIMARY KEY(issuer,partition,generation)) STRICT; CREATE TABLE consumed(id BLOB PRIMARY KEY) STRICT; CREATE TABLE effects(id INTEGER PRIMARY KEY) STRICT;');
  db.prepare('INSERT INTO registry VALUES(?,?,?,?)').run(...['issuer','partition','generation','epoch'].map(k=>bytes(r[k])));
  f(db,path);
}finally{db.close();rmSync(dir,{recursive:true,force:true});}}
test('strict cutover rejects old key, downgrade, unauthorized rotation and forged epoch',()=>fixture(db=>{
  assert.equal(rotate(db,r,5n,false),false);
  assert.equal(rotate(db,r,5n,true),true);
  assert.equal(rotate(db,r,4n,true),false);
  assert.equal(rotate(db,r,5n,true),false);
  assert.equal(consume(db,r,mac(keyA,r),keys,10n),false);
  const newer={...r,epoch:5n};
  assert.equal(consume(db,newer,mac(keyA,newer),keys,10n),false);
  assert.equal(consume(db,newer,mac(keyB,newer),keys,10n),true);
  assert.equal(count(db),1);
}));
test('re-signing a consumed nonce under new key cannot duplicate effect, including reopen',()=>fixture((db,path)=>{
  assert.equal(consume(db,r,mac(keyA,r),keys,10n),true);
  assert.equal(rotate(db,r,5n,true),true);
  const reopened=open(path);try{
    const replay={...r,epoch:5n};
    assert.equal(consume(reopened,replay,mac(keyB,replay),keys,11n),false);
    const fresh={...replay,nonce:6n};
    assert.equal(consume(reopened,fresh,mac(keyB,fresh),keys,11n),true);
    assert.equal(count(reopened),2);
  }finally{reopened.close();}
}));
test('fixed-width replay namespace isolates issuer, partition, generation and nonce',()=>{
  const base=identity(r);
  for(const k of ['issuer','partition','generation','nonce'])assert.notDeepEqual(identity({...r,[k]:r[k]+1n}),base);
  assert.deepEqual(identity({...r,epoch:5n}),base);
  assert.throws(()=>identity({...r,nonce:MAX+1n}),RangeError);
});
