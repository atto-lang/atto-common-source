import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Executable protocol/storage reference, not production guest bindings.
// All keys and records used by these tests are synthetic.
const DOMAIN = Buffer.from('atto.auth.event.v1\0', 'ascii');
const MAX = (1n << 64n) - 1n;
const fields = ['issuer','tenant','generation','cursor','kind','subject','version'];
const u64 = n => typeof n === 'bigint' && n >= 0n && n <= MAX;
function encode(e) {
  if (!e || !fields.every(k => u64(e[k])) || e.kind > 3n) throw new TypeError('invalid event');
  const b = Buffer.alloc(DOMAIN.length + fields.length * 8);
  DOMAIN.copy(b);
  fields.forEach((k,i) => b.writeBigUInt64BE(e[k], DOMAIN.length + 8*i));
  return b;
}
function sign(key, bytes) { return createHmac('sha256',key).update(bytes).digest(); }
function verify(key, bytes, tag, issuer, tenant) {
  if (!Buffer.isBuffer(key) || key.length !== 32 || !Buffer.isBuffer(bytes) ||
      !Buffer.isBuffer(tag) || tag.length !== 32 || bytes.length !== DOMAIN.length + 56 ||
      !bytes.subarray(0,DOMAIN.length).equals(DOMAIN) || !u64(issuer) || !u64(tenant)) return null;
  if (!timingSafeEqual(sign(key,bytes),tag)) return null;
  const e = Object.fromEntries(fields.map((k,i)=>[k,bytes.readBigUInt64BE(DOMAIN.length+8*i)]));
  return e.issuer===issuer && e.tenant===tenant && e.kind<=3n ? e : null;
}
const key = Buffer.alloc(32,0x42);
const event = {issuer:1n,tenant:2n,generation:3n,cursor:4n,kind:0n,subject:5n,version:MAX};
test('authenticated fixed-width domain-separated event and partition binding',()=>{
  const b=encode(event), t=sign(key,b);
  assert.deepEqual(verify(key,b,t,1n,2n),event);
  assert.equal(verify(key,b,t,1n,3n),null);
  assert.equal(verify(key,b,t,2n,2n),null);
  assert.equal(verify(Buffer.alloc(32,1),b,t,1n,2n),null);
  assert.equal(verify(key,b,t.subarray(0,31),1n,2n),null);
  assert.equal(verify(key,Buffer.concat([b,Buffer.alloc(1)]),t,1n,2n),null);
  let mutations=0;
  for(let i=0;i<b.length;i++) for(let bit=0;bit<8;bit++){
    const changed=Buffer.from(b);changed[i]^=1<<bit;
    assert.equal(verify(key,changed,t,1n,2n),null);mutations++;
  }
  for(let i=0;i<t.length;i++) for(let bit=0;bit<8;bit++){
    const changed=Buffer.from(t);changed[i]^=1<<bit;
    assert.equal(verify(key,b,changed,1n,2n),null);mutations++;
  }
  assert.throws(()=>encode({...event,kind:4n}),TypeError);
  assert.throws(()=>encode({...event,version:MAX+1n}),TypeError);
  assert.throws(()=>encode({...event,version:-1n}),TypeError);
  console.log('AUTH_MUTATIONS_REJECTED='+mutations);
});

// SQLite reference: integer epochs are deliberately limited to the signed range.
// Atomic conditional insertion models a database-owned effect, not remote I/O.
const SQL = `CREATE TABLE auth (issuer INTEGER, tenant INTEGER, subject INTEGER, resource INTEGER,
  u INTEGER NOT NULL, s INTEGER NOT NULL, t INTEGER NOT NULL, p INTEGER NOT NULL,
  PRIMARY KEY(issuer,tenant,subject,resource)) STRICT;
CREATE TABLE effects (id INTEGER PRIMARY KEY, issuer INTEGER, tenant INTEGER, subject INTEGER, resource INTEGER) STRICT;`;
const FENCE = `INSERT INTO effects(issuer,tenant,subject,resource)
SELECT issuer,tenant,subject,resource FROM auth
WHERE issuer=? AND tenant=? AND subject=? AND resource=? AND u=? AND s=? AND t=? AND p=?`;
test('atomic SQLite effect fence rejects each revoked scope and wrong context',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(SQL);
    const insert=db.prepare('INSERT INTO auth VALUES(1,2,3,4,0,0,0,0)');
    const fence=db.prepare(FENCE);
    const context=[1,2,3,4];let checks=0;
    for(let old=0;old<16;old++) for(let changed=0;changed<16;changed++){
      const before=[0,1,2,3].map(i=>(old>>i)&1);
      const after=before.map((v,i)=>v+((changed>>i)&1));
      db.exec('DELETE FROM auth; DELETE FROM effects; BEGIN IMMEDIATE');
      insert.run();db.prepare('UPDATE auth SET u=?,s=?,t=?,p=?').run(...before);
      db.exec('COMMIT');
      db.exec('BEGIN IMMEDIATE');
      db.prepare('UPDATE auth SET u=?,s=?,t=?,p=?').run(...after);db.exec('COMMIT');
      db.exec('BEGIN IMMEDIATE');
      assert.equal(fence.run(...context,...before).changes,changed===0?1:0);checks++;
      for(let i=0;i<4;i++){
        const wrong=context.map((v,j)=>i===j?v+10:v);
        assert.equal(fence.run(...wrong,...after).changes,0);checks++;
      }
      db.exec('ROLLBACK');
      assert.equal(db.prepare('SELECT count(*) AS n FROM effects').get().n,0);
      db.exec('BEGIN IMMEDIATE');
      assert.equal(fence.run(...context,...after).changes,1);checks++;
      db.exec('COMMIT');
      assert.equal(db.prepare('SELECT count(*) AS n FROM effects').get().n,1);
    }
    console.log('SQLITE_FENCE_CHECKS='+checks);
  } finally {db.close();}
});
