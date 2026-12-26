import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, timingSafeEqual, createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
// Reuse the exact transactional recipient and acknowledgement reference without registering its tests twice.
process.env.ATTO_OUTBOX_CHILD='1';
const {receive,ack}=await import('./fenced-outbox-v1.test.mjs');
delete process.env.ATTO_OUTBOX_CHILD;
const domain=Buffer.from('atto.outbox.receipt.v1\0','ascii');
const key=Buffer.alloc(32,0x42), other=Buffer.alloc(32,0x24);
const context={sender:1n,recipient:2n,tenant:3n,revision:4n};
const names=['sender','recipient','tenant','revision'];
const fixed=(b,n)=>Buffer.isBuffer(b)&&b.length===n;
const validContext=c=>c&&names.every(k=>typeof c[k]==='bigint'&&c[k]>=0n&&c[k]<=0xffffffffffffffffn);
function encode(c,r){if(!validContext(c)||!fixed(r?.id,32)||!fixed(r?.digest,32))throw new RangeError('receipt');const b=Buffer.alloc(domain.length+96);domain.copy(b);names.forEach((k,i)=>b.writeBigUInt64BE(c[k],domain.length+i*8));r.id.copy(b,domain.length+32);r.digest.copy(b,domain.length+64);return b;}
function sign(k,b){if(!fixed(k,32))throw new RangeError('key');return createHmac('sha256',k).update(b).digest();}
function verify(c,k,bytes,tag){if(!validContext(c)||!fixed(k,32)||!fixed(bytes,domain.length+96)||!fixed(tag,32))return null;const b=Buffer.from(bytes),t=Buffer.from(tag);if(!b.subarray(0,domain.length).equals(domain)||!timingSafeEqual(sign(k,b),t)||!names.every((n,i)=>b.readBigUInt64BE(domain.length+i*8)===c[n]))return null;return {id:b.subarray(domain.length+32,domain.length+64),digest:b.subarray(domain.length+64)};}
// Trusted relay admission remains an assumption. Sign only after the recipient transaction commits.
function deliver(db,c,k,r){if(!validContext(c)||!fixed(k,32))return null;const receipt=receive(db,r);if(!receipt)return null;const frame=encode(c,receipt);return {frame,tag:sign(k,frame)};}
function acknowledge(db,c,k,r){const v=verify(c,k,r?.frame,r?.tag);return v!==null&&ack(db,v);}
const payload=Buffer.from('effect'), id=Buffer.alloc(32,1), digest=createHash('sha256').update(payload).digest();
const request={id,digest,payload};
function fixture(fn){const a=new DatabaseSync(':memory:'),b=new DatabaseSync(':memory:');try{a.exec('CREATE TABLE outbox(id BLOB PRIMARY KEY,payload BLOB,digest BLOB,acked INTEGER DEFAULT 0) STRICT');a.prepare('INSERT INTO outbox(id,payload,digest) VALUES(?,?,?)').run(id,payload,digest);b.exec('CREATE TABLE received(id BLOB PRIMARY KEY,digest BLOB,payload BLOB) STRICT; CREATE TABLE applied(id BLOB PRIMARY KEY,payload BLOB) STRICT');fn(a,b);}finally{a.close();b.close();}}
const acked=a=>a.prepare('SELECT acked FROM outbox').get().acked;
const count=b=>b.prepare('SELECT count(*) n FROM applied').get().n;
test('authenticated receipt follows recipient commit; retries idempotent',()=>fixture((a,b)=>{const r=deliver(b,context,key,request);assert.ok(r);assert.equal(count(b),1);assert.deepEqual(deliver(b,context,key,request),r);assert.equal(acknowledge(a,context,key,r),true);assert.equal(acknowledge(a,context,key,r),false);assert.equal(acked(a),1);assert.equal(count(b),1);}));
test('failed recipient transaction produces no receipt or effect',()=>fixture((a,b)=>{b.exec("CREATE TRIGGER fail BEFORE INSERT ON applied BEGIN SELECT RAISE(ABORT,'injected'); END");assert.throws(()=>deliver(b,context,key,request),/injected/);assert.equal(count(b),0);assert.equal(b.prepare('SELECT count(*) n FROM received').get().n,0);assert.equal(acked(a),0);b.exec('DROP TRIGGER fail');assert.equal(acknowledge(a,context,key,deliver(b,context,key,request)),true);}));
test('partition, signing revision, request and digest are bound',()=>fixture((a,b)=>{const r=deliver(b,context,key,request);for(const n of names)assert.equal(acknowledge(a,{...context,[n]:context[n]+1n},key,r),false);assert.equal(acknowledge(a,context,other,r),false);for(const n of ['id','digest']){const f=encode(context,{...request,[n]:Buffer.alloc(32,9)});assert.equal(acknowledge(a,context,key,{frame:f,tag:sign(key,f)}),false);}assert.equal(acked(a),0);assert.equal(acknowledge(a,context,key,r),true);}));
test('every single-bit mutation rejected',()=>{const f=encode(context,request),t=sign(key,f);let n=0;for(const [bytes,isTag] of [[f,false],[t,true]])for(let i=0;i<bytes.length;i++)for(let j=0;j<8;j++){const m=Buffer.from(bytes);m[i]^=1<<j;assert.equal(verify(context,key,isTag?f:m,isTag?m:t),null);n++;}assert.equal(n,(f.length+t.length)*8);console.log('RECEIPT_TAMPERS='+n+' GOLDEN='+t.toString('hex'));});
test('u64 context boundaries and exact length',()=>{const values=[0n,1n,(1n<<63n)-1n,1n<<63n,(1n<<64n)-1n];let n=0;for(const a of values)for(const b of values){const c={sender:a,recipient:b,tenant:a,revision:b};const f=encode(c,request),t=sign(key,f);assert.ok(verify(c,key,f,t));assert.equal(verify(c,key,f.subarray(1),t),null);assert.equal(verify(c,key,f,t.subarray(1)),null);n++;}assert.equal(n,25);});
