import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
// One provisioned stream; synthetic keys and protected durable sender state.
const domain=Buffer.from('atto.outbox.ack-prefix.v1\0');
const receiptDomain=Buffer.from('atto.outbox.seq-result.v1\0');
const stream=Buffer.alloc(32,0x19), ackKey=Buffer.alloc(32,0x73), receiptKey=Buffer.alloc(32,0x42);
const enc=n=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(n);return b;};
const dec=b=>Buffer.from(b).readBigUInt64BE();
const mac=(k,b)=>createHmac('sha256',k).update(b).digest();
const route=Buffer.concat([stream,...[1n,2n,3n,4n].map(enc)]);
const receipt=(n,d)=>{const frame=Buffer.concat([receiptDomain,route,enc(n),d]);return {frame,tag:mac(receiptKey,frame)};};
const ack=n=>{const frame=Buffer.concat([domain,route,enc(n)]);return {frame,tag:mac(ackKey,frame)};};
function open(p){const d=new DatabaseSync(p);d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=0');return d;}
function init(d){d.exec('CREATE TABLE state(singleton INTEGER PRIMARY KEY CHECK(singleton=1),consumed BLOB NOT NULL CHECK(length(consumed)=8)) STRICT; CREATE TABLE pending(seq BLOB PRIMARY KEY CHECK(length(seq)=8),digest BLOB NOT NULL CHECK(length(digest)=32)) STRICT;');d.prepare('INSERT INTO state VALUES(1,?)').run(enc(0n));for(let n=1n;n<=4n;n++)d.prepare('INSERT INTO pending VALUES(?,?)').run(enc(n),Buffer.alloc(32,Number(n)));}
const high=d=>dec(d.prepare('SELECT consumed FROM state WHERE singleton=1').get().consumed);
function consume(d,r,hook=()=>{}){if(!Buffer.isBuffer(r?.frame)||r.frame.length!==receiptDomain.length+104||!Buffer.isBuffer(r.tag)||r.tag.length!==32)return null;const b=Buffer.from(r.frame),t=Buffer.from(r.tag),o=receiptDomain.length;if(!b.subarray(0,o).equals(receiptDomain)||!b.subarray(o,o+64).equals(route)||!timingSafeEqual(mac(receiptKey,b),t))return null;const n=dec(b.subarray(o+64,o+72)),digest=b.subarray(o+72);d.exec('BEGIN IMMEDIATE');let committed=false;try{const h=high(d);if(n===0n||n<=h||h===0xffffffffffffffffn||n!==h+1n){d.exec('COMMIT');return null;}const p=d.prepare('SELECT digest FROM pending WHERE seq=?').get(enc(n));if(!p||!Buffer.from(p.digest).equals(digest)){d.exec('COMMIT');return null;}d.prepare('DELETE FROM pending WHERE seq=?').run(enc(n));d.prepare('UPDATE state SET consumed=? WHERE singleton=1').run(enc(n));hook('written');d.exec('COMMIT');committed=true;hook('committed');return ack(n);}catch(e){if(!committed)d.exec('ROLLBACK');throw e;}}
// Recovery emits only the durable prefix; never a caller-supplied target.
function recover(d){const h=high(d);return h===0n?null:ack(h);}
const good=n=>receipt(n,Buffer.alloc(32,Number(n)));
const target=r=>dec(r.frame.subarray(-8));
function fixture(fn){const dir=mkdtempSync(join(tmpdir(),'atto-durable-ack-')),p=join(dir,'db'),d=open(p);try{init(d);fn(d,p);}finally{d.close();rmSync(dir,{recursive:true,force:true});}}
export {open,consume,good};
if(process.env.ATTO_DURABLE_ACK_CHILD!=='1'){
 test('no gap, wrong digest, bad tag or replay can advance',()=>fixture(d=>{assert.equal(recover(d),null);assert.equal(consume(d,good(2n)),null);assert.equal(consume(d,receipt(1n,Buffer.alloc(32))),null);assert.equal(consume(d,{...good(1n),tag:Buffer.alloc(32)}),null);assert.equal(high(d),0n);assert.equal(target(consume(d,good(1n))),1n);assert.equal(consume(d,good(1n)),null);assert.equal(target(recover(d)),1n);assert.equal(target(consume(d,good(2n))),2n);assert.equal(target(recover(d)),2n);}));
 test('database failure cannot sign or advance',()=>fixture(d=>{d.exec("CREATE TRIGGER fail BEFORE UPDATE ON state BEGIN SELECT RAISE(ABORT,'injected'); END");assert.throws(()=>consume(d,good(1n)),/injected/);assert.equal(recover(d),null);assert.equal(d.prepare('SELECT count(*) n FROM pending').get().n,4);d.exec('DROP TRIGGER fail');assert.equal(target(consume(d,good(1n))),1n);}));
 for(const stage of ['written','committed'])test('SIGKILL consumption '+stage,()=>fixture((d,p)=>{const code='import {open,consume,good} from '+JSON.stringify(import.meta.url)+';const d=open(process.argv[1]);consume(d,good(1n),x=>{if(x===process.argv[2])process.kill(process.pid,"SIGKILL")});process.exit(91);';const c=spawnSync(process.execPath,['--input-type=module','-e',code,p,stage],{env:{...process.env,ATTO_DURABLE_ACK_CHILD:'1'},timeout:10000});assert.equal(c.signal,'SIGKILL',String(c.stderr));assert.equal(high(d),stage==='written'?0n:1n);assert.equal(d.prepare('SELECT count(*) n FROM pending').get().n,stage==='written'?4:3);if(stage==='written')assert.equal(recover(d),null);else assert.equal(target(recover(d)),1n);}));
 test('receipt tampering cannot advance durable prefix',()=>fixture(d=>{const r=good(1n);let n=0;for(const [b,isTag] of [[r.frame,false],[r.tag,true]])for(let i=0;i<b.length;i++)for(let j=0;j<8;j++){const m=Buffer.from(b);m[i]^=1<<j;assert.equal(consume(d,isTag?{...r,tag:m}:{...r,frame:m}),null);n++;}assert.equal(high(d),0n);assert.equal(n,(r.frame.length+r.tag.length)*8);console.log('DURABLE_ACK_TAMPERS='+n);}));
}
