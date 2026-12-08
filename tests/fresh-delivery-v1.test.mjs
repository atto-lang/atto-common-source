import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// One independently trusted authority/recipient database. No remote-effect guarantee.
// Fixed fixture key and trusted clock callback; application cannot supply the clock.
const DOMAIN=Buffer.from('atto.outbox.fresh.v1\0','ascii');
const F=['sender','recipient','tenant','revision','subject','session','resource','action','generation','cursor','u','s','t','p','issued','expires'];
const key=Buffer.alloc(32,0x42),id=Buffer.alloc(32,1),payload=Buffer.from('effect');
const hash=b=>createHash('sha256').update(b).digest();
const mac=b=>createHmac('sha256',key).update(b).digest();
const u64=n=>typeof n==='bigint'&&n>=0n&&n<=0xffffffffffffffffn;
const enc=n=>{if(!u64(n))throw RangeError('u64');const b=Buffer.alloc(8);b.writeBigUInt64BE(n);return b;};
const dec=b=>Buffer.from(b).readBigUInt64BE();
const fixed=(b,n)=>Buffer.isBuffer(b)&&b.length===n;
const initial={sender:1n,recipient:2n,tenant:3n,revision:4n,subject:5n,session:6n,resource:7n,action:8n,generation:9n,cursor:10n,u:11n,s:12n,t:13n,p:14n,issued:15n,expires:20n};
function frame(c,r=id,p=payload){if(!fixed(r,32)||!Buffer.isBuffer(p)||p.length<1||p.length>4096)throw RangeError('payload');const len=Buffer.alloc(4);len.writeUInt32BE(p.length);return Buffer.concat([DOMAIN,...F.map(n=>enc(c[n])),r,hash(p),len,p]);}
function verify(b,t){const off=DOMAIN.length+128; if(!Buffer.isBuffer(b)||b.length<off+69||b.length>off+4164||!fixed(t,32))return null;const f=Buffer.from(b),tag=Buffer.from(t);if(!f.subarray(0,DOMAIN.length).equals(DOMAIN)||!timingSafeEqual(mac(f),tag))return null;const p=f.subarray(off+68),d=f.subarray(off+32,off+64);if(f.readUInt32BE(off+64)!==p.length||!hash(p).equals(d))return null;return {c:Object.fromEntries(F.map((n,i)=>[n,f.readBigUInt64BE(DOMAIN.length+8*i)])),id:f.subarray(off,off+32),d,p};}
const identity=F.slice(0,14);
function open(path){const d=new DatabaseSync(path);d.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');return d;}
function initialize(d){d.exec('CREATE TABLE authority('+identity.map(n=>n+' BLOB NOT NULL CHECK(length('+n+')=8)').join(',')+',high BLOB NOT NULL CHECK(length(high)=8),allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),singleton INTEGER PRIMARY KEY CHECK(singleton=1)) STRICT; CREATE TABLE effects(partition BLOB NOT NULL,id BLOB NOT NULL,digest BLOB NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(partition,id)) STRICT');d.prepare('INSERT INTO authority VALUES('+Array(17).fill('?').join(',')+')').run(...identity.map(n=>enc(initial[n])),enc(15n),1,1);}
function receive(d,bytes,tag,clock){const r=verify(bytes,tag);if(!r)return 'DENIED';d.exec('BEGIN IMMEDIATE');try{const s=d.prepare('SELECT * FROM authority WHERE singleton=1').get();const finish=result=>{d.exec('COMMIT');return result;};const now=clock();if(!s||!u64(now)||now<dec(s.high)){if(s)d.exec('UPDATE authority SET allowed=0');return finish('DENIED');}d.prepare('UPDATE authority SET high=?').run(enc(now));const c=r.c;if(s.allowed!==1||identity.some(n=>c[n]!==dec(s[n]))||c.issued>now||now>=c.expires||c.expires-c.issued>5n)return finish('DENIED');const partition=Buffer.concat([enc(c.sender),enc(c.recipient),enc(c.tenant)]);const old=d.prepare('SELECT digest,payload FROM effects WHERE partition=? AND id=?').get(partition,r.id);if(old)return finish(Buffer.from(old.digest).equals(r.d)&&Buffer.from(old.payload).equals(r.p)?'ALREADY_APPLIED':'DENIED');d.prepare('INSERT INTO effects VALUES(?,?,?,?)').run(partition,r.id,r.d,r.p);return finish('APPLIED');}catch(e){d.exec('ROLLBACK');throw e;}}
function fixture(fn){const dir=mkdtempSync(join(tmpdir(),'atto-fresh-')),path=join(dir,'db');const a=open(path),b=open(path);try{initialize(a);fn(a,b);}finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}}
const send=(d,c=initial,now=16n,r=id,p=payload)=>{const f=frame(c,r,p);return receive(d,f,mac(f),()=>now);};
const count=d=>d.prepare('SELECT count(*) n FROM effects').get().n;
test('current authorization and exact effect identity; revoked retry denied',()=>fixture((a,b)=>{assert.equal(send(a),'APPLIED');assert.equal(send(b),'ALREADY_APPLIED');assert.equal(send(b,initial,16n,id,Buffer.from('different')),'DENIED');b.exec('UPDATE authority SET allowed=0');assert.equal(send(a),'DENIED');assert.equal(count(a),1);}));
test('every authority field fenced at application, not enqueue',()=>{for(const n of identity)fixture((a,b)=>{b.prepare('UPDATE authority SET '+n+'=?').run(enc(initial[n]+1n));assert.equal(send(a),'DENIED');assert.equal(count(a),0);});});
test('revocation and application serialize; competing writer cannot publish',()=>fixture((a,b)=>{b.exec('BEGIN IMMEDIATE; UPDATE authority SET allowed=0');assert.throws(()=>send(a),/locked/);assert.equal(count(a),0);b.exec('COMMIT');assert.equal(send(a),'DENIED');assert.equal(count(a),0);}));
test('rollback, expiry and trusted-clock high water',()=>fixture((a,b)=>{assert.equal(send(a,initial,20n),'DENIED');assert.equal(send(b,initial,19n),'DENIED');assert.equal(send(a,{...initial,issued:20n,expires:25n},21n),'DENIED');assert.equal(count(a),0);}));
test('all timing combinations with exclusive expiry and five-tick limit',()=>{let n=0;for(let i=14n;i<=18n;i++)for(let e=14n;e<=23n;e++)for(let now=14n;now<=23n;now++)fixture((a)=>{assert.equal(send(a,{...initial,issued:i,expires:e},now)==='APPLIED',now>=15n&&i<=now&&now<e&&e-i<=5n);n++;});assert.equal(n,500);console.log('FRESH_TIMING='+n);});
test('recipient failure rolls back the effect and permits safe retry',()=>fixture((a,b)=>{a.exec("CREATE TRIGGER fail BEFORE INSERT ON effects BEGIN SELECT RAISE(ABORT,'injected'); END");assert.throws(()=>send(b),/injected/);assert.equal(count(a),0);a.exec('DROP TRIGGER fail');assert.equal(send(b),'APPLIED');assert.equal(count(a),1);}));
test('every single-bit mutation rejected, including scope versions and expiry',()=>{const f=frame(initial),t=mac(f);let n=0;for(const [v,isTag] of [[f,false],[t,true]])for(let i=0;i<v.length;i++)for(let bit=0;bit<8;bit++){const b=Buffer.from(v);b[i]^=1<<bit;assert.equal(verify(isTag?f:b,isTag?b:t),null);n++;}assert.equal(n,(f.length+t.length)*8);console.log('FRESH_TAMPER='+n+' GOLDEN='+t.toString('hex'));});
test('unsigned exact boundary; malformed authenticated length and digest denied',()=>fixture((a)=>{for(const n of identity)a.prepare('UPDATE authority SET '+n+'=?').run(enc(0xffffffffffffffffn));const c={...initial,...Object.fromEntries(identity.map(n=>[n,0xffffffffffffffffn]))};assert.equal(send(a,c),'APPLIED');const f=frame(c),bad=Buffer.from(f);bad[DOMAIN.length+128+32]^=1;assert.equal(receive(a,bad,mac(bad),()=>16n),'DENIED');assert.equal(receive(a,f.subarray(0,-1),mac(f.subarray(0,-1)),()=>16n),'DENIED');}));
