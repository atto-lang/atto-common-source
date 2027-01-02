import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Synthetic, host-only SQLite oracle. No network or production credentials.
function withDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'atto-auth-'));
  const file = join(dir, 'auth.db');
  const a = new DatabaseSync(file);
  a.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=0; PRAGMA synchronous=FULL');
  const b = new DatabaseSync(file);
  b.exec('PRAGMA busy_timeout=0; PRAGMA synchronous=FULL');
  try { fn(a,b,file); }
  finally { b.close(); a.close(); rmSync(dir,{recursive:true,force:true}); }
}
const AUTH = `CREATE TABLE auth(issuer INTEGER, tenant INTEGER, subject INTEGER, session INTEGER,
resource INTEGER, action INTEGER, allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),
u INTEGER NOT NULL,s INTEGER NOT NULL,t INTEGER NOT NULL,p INTEGER NOT NULL,
PRIMARY KEY(issuer,tenant,subject,session,resource,action)) STRICT;
CREATE TABLE effects(id INTEGER PRIMARY KEY, issuer INTEGER, tenant INTEGER, subject INTEGER,
session INTEGER, resource INTEGER, action INTEGER) STRICT;`;
const FENCE = `INSERT INTO effects(issuer,tenant,subject,session,resource,action)
SELECT issuer,tenant,subject,session,resource,action FROM auth
WHERE issuer=? AND tenant=? AND subject=? AND session=? AND resource=? AND action=?
AND allowed=1 AND u=? AND s=? AND t=? AND p=?`;
const ctx = [1,2,3,4,5,6];
const old = [0,0,0,0];
const count = db => db.prepare('SELECT count(*) AS n FROM effects').get().n;

test('two WAL connections fence stale readers, writer exclusion and denied actions',()=>withDb((a,b)=>{
  a.exec(AUTH);
  const add=a.prepare('INSERT INTO auth VALUES(?,?,?,?,?,?,1,0,0,0,0)');
  const write=a.prepare(FENCE);
  let stale=0,busy=0,denied=0,committed=0;
  for(const column of ['u','s','t','p']) {
    a.exec('DELETE FROM auth; DELETE FROM effects'); add.run(...ctx);
    a.exec('BEGIN');
    assert.equal(a.prepare('SELECT u+s+t+p AS v FROM auth').get().v,0);
    b.exec(`BEGIN IMMEDIATE; UPDATE auth SET ${column}=1; COMMIT`);
    // SQLite refuses to upgrade a stale WAL read snapshot to a writer.
    assert.throws(()=>write.run(...ctx,...old),e=>e.code==='ERR_SQLITE_ERROR' && (e.errcode & 255)===5);
    a.exec('ROLLBACK');busy++;
    assert.equal(write.run(...ctx,...old).changes,0);stale++;
    const fresh=a.prepare('SELECT u,s,t,p FROM auth').get();
    const v=[fresh.u,fresh.s,fresh.t,fresh.p];
    for(let i=0;i<ctx.length;i++){
      const wrong=ctx.map((x,j)=>i===j?x+100:x);
      assert.equal(write.run(...wrong,...v).changes,0);denied++;
    }
    a.exec('BEGIN IMMEDIATE');
    assert.equal(write.run(...ctx,...v).changes,1);
    assert.throws(()=>b.exec('BEGIN IMMEDIATE'),e=>e.code==='ERR_SQLITE_ERROR' && (e.errcode & 255)===5);
    assert.equal(count(b),0); // uncommitted effect is invisible
    a.exec('COMMIT');assert.equal(count(b),1);committed++;
    b.exec('UPDATE auth SET allowed=0');
    assert.equal(write.run(...ctx,...v).changes,0);denied++;
  }
  assert.deepEqual({stale,busy,denied,committed},{stale:4,busy:4,denied:28,committed:4});
  console.log('WAL_FENCE_PASS stale=4 busy=4 denied=28 committed=4');
}));

// Model one authority partition. Signed safe-integer subset, not full u64 wire format.
// Persist only replay/recovery high-water state; it NEVER grants claims eligibility.
const LIMIT=Number.MAX_SAFE_INTEGER;
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const schema=`CREATE TABLE stream(id INTEGER PRIMARY KEY CHECK(id=1),gen INTEGER NOT NULL,
cursor INTEGER NOT NULL,ready INTEGER NOT NULL CHECK(ready IN (0,1))) STRICT;
CREATE TABLE floors(kind INTEGER,subject INTEGER,version INTEGER NOT NULL,
PRIMARY KEY(kind,subject)) STRICT; INSERT INTO stream VALUES(1,1,0,1);`;
const state=db=>db.prepare('SELECT gen,cursor,ready FROM stream WHERE id=1').get();
function tx(db,fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}
const floor=(db,k,s)=>db.prepare('SELECT version FROM floors WHERE kind=? AND subject=?').get(k,s)?.version;
function apply(db,e,verified,inject=false){return tx(db,()=>{
  const st=state(db);
  const reject=()=>{db.exec('UPDATE stream SET ready=0');return false;};
  if(!st.ready||!verified||!e||![e.gen,e.cursor,e.kind,e.subject,e.version].every(valid)||
      e.kind>3||e.gen!==st.gen||st.cursor>=LIMIT||e.cursor!==st.cursor+1||
      e.version<(floor(db,e.kind,e.subject)??0))return reject();
  db.prepare('INSERT INTO floors VALUES(?,?,?) ON CONFLICT(kind,subject) DO UPDATE SET version=excluded.version').run(e.kind,e.subject,e.version);
  if(inject)throw Error('injected transaction failure');
  db.prepare('UPDATE stream SET cursor=?,ready=?').run(e.cursor,Number(e.cursor<LIMIT));
  return true;
});}
function recover(db,gen,cursor,entries,verified){return tx(db,()=>{
  const st=state(db);
  if(st.ready||!verified||!valid(gen)||gen<=st.gen||!valid(cursor)||cursor>=LIMIT||!Array.isArray(entries)||entries.length>16)return false;
  const incoming=new Map();
  for(const e of entries){
    if(!e||![e.kind,e.subject,e.version].every(valid)||e.kind>3)return false;
    const k=`${e.kind}:${e.subject}`;if(incoming.has(k))return false;incoming.set(k,e.version);
  }
  for(const e of db.prepare('SELECT kind,subject,version FROM floors').all()){
    const v=incoming.get(`${e.kind}:${e.subject}`);if(v===undefined||v<e.version)return false;
  }
  db.exec('DELETE FROM floors');
  const put=db.prepare('INSERT INTO floors VALUES(?,?,?)');for(const e of entries)put.run(e.kind,e.subject,e.version);
  db.prepare('UPDATE stream SET gen=?,cursor=?,ready=1').run(gen,cursor);
  return true;
});}
const evt=(gen,cursor,kind=0,subject=7,version=2)=>({gen,cursor,kind,subject,version});
test('durable replay high water and floor publication are failure atomic',()=>withDb((a,b,file)=>{
  a.exec(schema);
  assert.equal(apply(a,evt(1,1),true),true);
  assert.throws(()=>apply(a,evt(1,2,0,7,3),true,true),/injected/);
  assert.equal(state(b).cursor,1);assert.equal(floor(b,0,7),2);
  assert.equal(apply(b,evt(1,2,0,7,3),true),true);
  // Open a fresh connection: cursor and floors are durable across connection restart.
  const c=new DatabaseSync(file);
  try {
    assert.equal(state(c).cursor,2);assert.equal(floor(c,0,7),3);
    assert.equal(apply(c,evt(1,2,0,7,3),true),false); // replay disables fast path
    assert.equal(state(a).ready,0);
    const old=[{kind:0,subject:7,version:3}];
    for(const [g,seq,entries,verified] of [[1,2,old,true],[2,0,[],true],[2,0,[{...old[0],version:2}],true],[2,0,old,false],[2,0,[...old,...old],true],[2,LIMIT,old,true]]){
      assert.equal(recover(b,g,seq,entries,verified),false);
      assert.equal(state(c).gen,1);assert.equal(state(c).ready,0);assert.equal(floor(c,0,7),3);
    }
    assert.equal(recover(b,2,0,old,true),true);
    assert.equal(state(c).gen,2);assert.equal(state(c).cursor,0);assert.equal(floor(c,0,7),3);
    assert.equal(apply(c,evt(1,3,0,7,4),true),false);
    assert.equal(state(a).ready,0);assert.equal(state(a).gen,2);
  }finally{c.close();}
  console.log('DURABLE_REPLAY_PASS rollback=1 restart=1 rejected_recoveries=6 accepted_recoveries=1 replay_denials=2');
}));
