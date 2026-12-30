import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

// Isolated host reference. Authority inputs and the relay/recipient channel are trusted.
// Enqueue is the authorization linearization point: committed obligations survive revocation.
// Not appropriate for effects requiring a fresh authorization decision at actual delivery.
const hash=b=>createHash('sha256').update(b).digest();
const same=(a,b)=>Buffer.from(a).equals(Buffer.from(b));
const fixed=(b,n)=>Buffer.isBuffer(b)&&b.length===n;
const id=Buffer.alloc(32,1), owner=Buffer.alloc(32,2), cp=Buffer.alloc(88,3), body=Buffer.from('effect');
function open(path){const db=new DatabaseSync(path);db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=0;');return db;}
function tx(db,fn,hook=()=>{}){db.exec('BEGIN IMMEDIATE');let committed=false;try{const r=fn();hook('written');db.exec('COMMIT');committed=true;hook('committed');return r;}catch(e){if(!committed)db.exec('ROLLBACK');throw e;}}
function init(a,b){a.exec(`CREATE TABLE authority(owner BLOB NOT NULL,epoch INTEGER NOT NULL,deadline INTEGER NOT NULL,cp BLOB NOT NULL,tenant INTEGER NOT NULL,high INTEGER NOT NULL,u INTEGER NOT NULL,s INTEGER NOT NULL,t INTEGER NOT NULL,p INTEGER NOT NULL) STRICT;
 CREATE TABLE outbox(id BLOB PRIMARY KEY CHECK(length(id)=32),payload BLOB NOT NULL CHECK(length(payload) BETWEEN 1 AND 4096),digest BLOB NOT NULL CHECK(length(digest)=32),acked INTEGER NOT NULL DEFAULT 0 CHECK(acked IN (0,1))) STRICT;`);
 a.prepare('INSERT INTO authority VALUES(?,1,20,?,2,10,1,1,1,1)').run(owner,cp);
 b.exec(`CREATE TABLE received(id BLOB PRIMARY KEY CHECK(length(id)=32),digest BLOB NOT NULL CHECK(length(digest)=32),payload BLOB NOT NULL) STRICT;
 CREATE TABLE applied(id BLOB PRIMARY KEY REFERENCES received(id),payload BLOB NOT NULL) STRICT;`);}
const request=(over={})=>({id,owner,cp,epoch:1,tenant:2,now:12,versions:[1,1,1,1],allowed:true,payload:body,...over});
function enqueue(a,r,hook){if(!fixed(r.id,32)||!fixed(r.owner,32)||!fixed(r.cp,88)||!Buffer.isBuffer(r.payload)||r.payload.length<1||r.payload.length>4096||r.allowed!==true||!Number.isSafeInteger(r.now)||r.now<0||!Array.isArray(r.versions)||r.versions.length!==4||![0,1,2,3].every(i=>Object.hasOwn(r.versions,i)&&Number.isSafeInteger(r.versions[i])&&r.versions[i]>=0))return false;
 const payload=Buffer.from(r.payload),digest=hash(payload);return tx(a,()=>{
  const s=a.prepare('SELECT * FROM authority').get();if(!s||r.now<s.high)return false;
  a.prepare('UPDATE authority SET high=?').run(r.now);
  if(!same(s.owner,r.owner)||s.epoch!==r.epoch||s.tenant!==r.tenant||r.now>=s.deadline||!same(s.cp,r.cp)||['u','s','t','p'].some((k,i)=>r.versions[i]<s[k]))return false;
  return a.prepare('INSERT INTO outbox(id,payload,digest) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING').run(r.id,payload,digest).changes===1;
 },hook);}
function pending(a){const r=a.prepare('SELECT id,payload,digest FROM outbox WHERE acked=0 LIMIT 1').get();return r&&{id:Buffer.from(r.id),payload:Buffer.from(r.payload),digest:Buffer.from(r.digest)};}
// The receipt and effect are committed in the same recipient transaction.
function receive(b,r,hook){if(!r||!fixed(r.id,32)||!fixed(r.digest,32)||!Buffer.isBuffer(r.payload)||r.payload.length<1||r.payload.length>4096||!same(hash(r.payload),r.digest))return null;
 return tx(b,()=>{const seen=b.prepare('SELECT digest,payload FROM received WHERE id=?').get(r.id);
 if(seen)return same(seen.digest,r.digest)&&same(seen.payload,r.payload)?{id:r.id,digest:r.digest}:null;
 b.prepare('INSERT INTO received VALUES(?,?,?)').run(r.id,r.digest,r.payload);
 b.prepare('INSERT INTO applied VALUES(?,?)').run(r.id,r.payload);
 return {id:r.id,digest:r.digest};},hook);}
function ack(a,r,hook){if(!r||!fixed(r.id,32)||!fixed(r.digest,32))return false;return tx(a,()=>a.prepare('UPDATE outbox SET acked=1 WHERE id=? AND digest=? AND acked=0').run(r.id,r.digest).changes===1,hook);}
const count=b=>b.prepare('SELECT count(*) n FROM applied').get().n;
function fixture(fn){const d=mkdtempSync(join(tmpdir(),'atto-outbox-')),ap=join(d,'a'),bp=join(d,'b');const a=open(ap),b=open(bp);try{init(a,b);fn(a,b,ap,bp);}finally{a.close();b.close();rmSync(d,{recursive:true,force:true});}}
const wrong=Buffer.alloc(32,9);
// Child uses exported fixture operations, with real process kill inside transaction hooks.
export {open,pending,receive,ack,enqueue,request};
if(process.env.ATTO_OUTBOX_CHILD!=='1'){
 test('owner, checkpoint, clock and lease fence enqueue',()=>{for(const x of [{owner:wrong},{epoch:2},{tenant:9},{cp:Buffer.alloc(88)},{now:20},{now:9},{allowed:false},{versions:Array(4)}])fixture((a,b)=>{assert.equal(enqueue(a,request(x)),false);assert.equal(pending(a),undefined);assert.equal(count(b),0);});fixture((a,b)=>{assert.equal(enqueue(a,request({now:12})),true);assert.equal(enqueue(a,request({now:11,id:wrong})),false);assert.equal(count(b),0);});});
 test('each scope rejects stale version; committed obligation survives revocation',()=>{for(let k=0;k<4;k++)fixture((a,b)=>{const v=[1,1,1,1];v[k]=0;assert.equal(enqueue(a,request({versions:v})),false);assert.equal(enqueue(a,request()),true);a.exec('UPDATE authority SET epoch=2,u=2,s=2,t=2,p=2');assert.equal(enqueue(a,request({id:wrong})),false);assert.equal(ack(a,receive(b,pending(a))),true);assert.equal(count(b),1);});});
 test('retry and payload substitution; receipt binding',()=>fixture((a,b)=>{assert.equal(enqueue(a,request()),true);assert.equal(enqueue(a,request({payload:Buffer.from('other')})),false);const r=pending(a),receipt=receive(b,r);assert.ok(receipt);assert.ok(receive(b,r));assert.equal(receive(b,{...r,payload:Buffer.from('other')}),null);const other=Buffer.from('other');assert.equal(receive(b,{...r,payload:other,digest:hash(other)}),null);assert.equal(ack(a,{...receipt,digest:wrong}),false);assert.equal(ack(a,receipt),true);assert.equal(ack(a,receipt),false);assert.equal(pending(a),undefined);assert.equal(count(b),1);}));
 for(const op of ['enqueue','receive','ack'])for(const stage of ['written','committed'])test('SIGKILL '+op+' '+stage,()=>fixture((a,b,ap,bp)=>{
  if(op!=='enqueue')assert.equal(enqueue(a,request()),true);if(op==='ack')assert.ok(receive(b,pending(a)));
  const code=`import {open,pending,receive,ack,enqueue,request} from ${JSON.stringify(pathToFileURL(import.meta.filename).href)};const [ap,bp,op,stage]=process.argv.slice(1);const a=open(ap),b=open(bp);const hook=x=>{if(x===stage)process.kill(process.pid,'SIGKILL');};if(op==='enqueue')enqueue(a,request(),hook);else if(op==='receive')receive(b,pending(a),hook);else ack(a,receive(b,pending(a)),hook);process.exit(91);`;
  const p=spawnSync(process.execPath,['--input-type=module','-e',code,ap,bp,op,stage],{env:{...process.env,ATTO_OUTBOX_CHILD:'1'},timeout:10000});assert.equal(p.signal,'SIGKILL',String(p.stderr));
  if(op==='enqueue')assert.equal(!!pending(a),stage==='committed');if(op==='receive')assert.equal(count(b),stage==='committed'?1:0);if(op==='ack')assert.equal(!!pending(a),stage==='written');
  if(!pending(a)&&op==='enqueue')assert.equal(enqueue(a,request()),true);const r=pending(a);if(r)assert.equal(ack(a,receive(b,r)),true);assert.equal(count(b),1);assert.equal(pending(a),undefined);
 }));
}
