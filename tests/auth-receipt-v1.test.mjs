import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Test-only symmetric authority, fixed schema and pinned key. Not a production key store.
const fields=['issuer','audience','partition','subject','session','resource','action','generation','user','sessionVersion','tenant','policy','issued','expires','nonce'];
const MAX=(1n<<64n)-1n;
const domain=Buffer.from('atto.auth.effect-receipt.v1\0','ascii');
function frame(r,payload) {
  if (!r || !Buffer.isBuffer(payload) || Object.keys(r).length!==fields.length) throw new TypeError('schema');
  const out=Buffer.alloc(fields.length*8);
  fields.forEach((k,i)=>{
    if (!Object.hasOwn(r,k)||typeof r[k]!=='bigint'||r[k]<0n||r[k]>MAX) throw new TypeError('u64');
    out.writeBigUInt64BE(r[k],i*8);
  });
  return Buffer.concat([domain,out,createHash('sha256').update(payload).digest()]);
}
function sign(key,r,payload) {return createHmac('sha256',key).update(frame(r,payload)).digest();}
function verify(key,r,payload,tag,expected,now) {
  try {
    if (!Buffer.isBuffer(tag)||tag.length!==32||typeof now!=='bigint'||now<0n||now>MAX) return false;
    const actual=sign(key,r,payload);
    if (!timingSafeEqual(actual,tag)||now<r.issued||now>=r.expires) return false;
    return fields.slice(0,12).every(k=>r[k]===expected[k]);
  } catch { return false; }
}
const key=Buffer.alloc(32,17), other=Buffer.alloc(32,18);
const r=Object.fromEntries(fields.map((k,i)=>[k,BigInt(i+1)]));
r.issued=10n;r.expires=20n;r.nonce=MAX;
const payload=Buffer.from('effect:credit:42');
const tag=sign(key,r,payload);
test('receipt authenticates exact payload and all fifteen fields',()=>{
  assert.equal(verify(key,r,payload,tag,r,10n),true);
  for(const k of fields) {
    const changed={...r,[k]:r[k]===MAX?MAX-1n:r[k]+1n};
    assert.equal(verify(key,changed,payload,tag,changed,11n),false,k);
  }
  for(let i=0;i<payload.length;i++) {
    const changed=Buffer.from(payload);changed[i]^=1;
    assert.equal(verify(key,r,changed,tag,r,11n),false);
  }
  assert.equal(verify(other,r,payload,tag,r,11n),false);
});
test('valid signature cannot authorize another target or authority version',()=>{
  for(const k of fields.slice(0,12)) assert.equal(verify(key,r,payload,tag,{...r,[k]:r[k]+1n},11n),false,k);
});
test('exclusive expiry, malformed schema and MAC fail closed',()=>{
  for(let now=9n;now<=21n;now++) assert.equal(verify(key,r,payload,tag,r,now),now>=10n&&now<20n);
  for(const x of [null,{}, {...r,extra:1n},{...r,issuer:-1n},{...r,issuer:MAX+1n},{...r,issuer:1}]) assert.equal(verify(key,x,payload,tag,r,11n),false);
  for(const x of [null,Buffer.alloc(31),Buffer.alloc(33),Buffer.alloc(32)]) assert.equal(verify(key,r,payload,x,r,11n),false);
});


// Single-partition SQLite fixture: receipt consumption and the local effect publish together.
// Trusted current versions and trusted observed time remain inputs, not a production authority.
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const bytes=n=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(n);return b;};
const number=b=>Buffer.from(b).readBigUInt64BE();
const receiptKey=x=>Buffer.concat([bytes(x.issuer),bytes(x.partition),bytes(x.generation),bytes(x.nonce)]);
function advance(db,now,trusted) {
  if(trusted!==true||typeof now!=='bigint'||now<0n||now>MAX)return false;
  const old=number(db.prepare('SELECT high FROM clock').get().high);
  if(now<old)return false;
  db.prepare('UPDATE clock SET high=?').run(bytes(now));return true;
}
function transaction(db,body) {
  db.exec('BEGIN IMMEDIATE');
  try { const ok=body();db.exec(ok?'COMMIT':'ROLLBACK');return ok; }
  catch(e){db.exec('ROLLBACK');throw e;}
}
function consume(db,receipt,p,mac,expected,now,trusted,abort=false) {
  return transaction(db,()=>{
    if(!advance(db,now,trusted)||!verify(key,receipt,p,mac,expected,now))return false;
    if(db.prepare('INSERT OR IGNORE INTO consumed VALUES(?,?)').run(receiptKey(receipt),bytes(receipt.expires)).changes!==1)return false;
    db.prepare('INSERT INTO effects(payload) VALUES(?)').run(p);
    return !abort;
  });
}
function purge(db,now,trusted) {
  return transaction(db,()=>{
    if(!advance(db,now,trusted))return false;
    db.prepare('DELETE FROM consumed WHERE expires<=?').run(bytes(now));return true;
  });
}
test('receipt consumption, purge and durable time fence survive reopen',()=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-receipt-')),path=join(dir,'db');
  let db=new DatabaseSync(path);
  const count=t=>db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE clock(high BLOB NOT NULL CHECK(length(high)=8)) STRICT; CREATE TABLE consumed(id BLOB PRIMARY KEY CHECK(length(id)=32),expires BLOB NOT NULL CHECK(length(expires)=8)) STRICT; CREATE TABLE effects(payload BLOB NOT NULL) STRICT;");
    db.prepare('INSERT INTO clock VALUES(?)').run(bytes(0n));
    assert.equal(consume(db,r,payload,tag,r,10n,true,true),false);
    assert.equal(count('effects'),0);assert.equal(count('consumed'),0);
    assert.equal(consume(db,r,payload,tag,r,10n,true),true);
    assert.equal(consume(db,r,payload,tag,r,11n,true),false);
    assert.equal(count('effects'),1);assert.equal(count('consumed'),1);
    assert.equal(purge(db,19n,true),true);assert.equal(count('consumed'),1);
    assert.equal(purge(db,20n,false),false);assert.equal(count('consumed'),1);
    assert.equal(purge(db,20n,true),true);assert.equal(count('consumed'),0);
    db.close();db=new DatabaseSync(path);
    assert.equal(number(db.prepare('SELECT high FROM clock').get().high),20n);
    assert.equal(consume(db,r,payload,tag,r,11n,true),false);
    assert.equal(consume(db,r,payload,tag,r,20n,true),false);
    assert.equal(purge(db,19n,true),false);
    assert.equal(count('effects'),1);assert.equal(count('consumed'),0);
  } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});
