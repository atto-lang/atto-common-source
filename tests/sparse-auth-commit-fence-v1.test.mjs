import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolated strong-mode fixture. Authentic receipt and trusted commit-time clock are adapter inputs.
const u64=v=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(v);return b;};
const receipt={id:1,partition:1,subject:2,session:3,resource:4,action:5,
  versions:[1n,2n,3n,4n],expires:20,authenticated:true};
function fixture(fn) {
  const dir=mkdtempSync(join(tmpdir(),'atto-fence-')),path=join(dir,'db');
  const a=new DatabaseSync(path),b=new DatabaseSync(path);
  try {
    a.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE authority(partition INTEGER,subject INTEGER,session INTEGER,resource INTEGER,action INTEGER,
        u BLOB,s BLOB,t BLOB,p BLOB, allowed INTEGER, PRIMARY KEY(partition,subject,session,resource,action)) STRICT;
      CREATE TABLE effects(id INTEGER PRIMARY KEY) STRICT;`);
    b.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=0');
    a.prepare('INSERT INTO authority VALUES(1,2,3,4,5,?,?,?,?,1)').run(...receipt.versions.map(u64));
    fn(a,b);
  } finally {a.close();b.close();rmSync(dir,{recursive:true,force:true});}
}
function fenced(db,r,target,now,{abort=false,interleave=()=>{}}={}) {
  if(!r.authenticated||!Number.isSafeInteger(r.expires)||
    !['partition','subject','session','resource','action'].every(k=>r[k]===target[k]))return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result=db.prepare(`INSERT OR IGNORE INTO effects SELECT ? FROM authority WHERE
      partition=? AND subject=? AND session=? AND resource=? AND action=? AND
      u=? AND s=? AND t=? AND p=? AND allowed=1`).run(r.id,target.partition,target.subject,target.session,target.resource,target.action,...r.versions.map(u64));
    if(result.changes!==1){db.exec('ROLLBACK');return false;}
    interleave();
    const observed=typeof now==='function'?now():now;
    const reject=abort||!Number.isSafeInteger(observed)||observed<0||observed>=r.expires;
    db.exec(reject?'ROLLBACK':'COMMIT');return !reject;
  } catch(e){db.exec('ROLLBACK');throw e;}
}
const count=db=>db.prepare('SELECT count(*) AS n FROM effects').get().n;
test('each authorization scope revocation rejects previously admitted receipt',()=>{
  for(const column of ['u','s','t','p'])fixture((a,b)=>{
    b.prepare(`UPDATE authority SET ${column}=?`).run(u64(99n));
    assert.equal(fenced(a,receipt,receipt,10),false);assert.equal(count(b),0);
  });
});
test('resource, subject, session, action, partition, expiry and authority binding',()=>fixture((a,b)=>{
  for(const k of ['partition','subject','session','resource','action'])assert.equal(fenced(a,receipt,{...receipt,[k]:99},10),false);
  assert.equal(fenced(a,{...receipt,authenticated:false},receipt,10),false);
  assert.equal(fenced(a,receipt,receipt,20),false);
  b.exec('UPDATE authority SET allowed=0');
  assert.equal(fenced(a,receipt,receipt,10),false);assert.equal(count(b),0);
}));
test('effect and authority check serialize against revocation; receipt replay rejected',()=>fixture((a,b)=>{
  assert.equal(fenced(a,receipt,receipt,10,{interleave:()=>{
    assert.equal(count(b),0);assert.throws(()=>b.exec('UPDATE authority SET allowed=0'),/locked/i);
  }}),true);
  assert.equal(count(b),1);assert.equal(fenced(a,receipt,receipt,10),false);
  b.exec('UPDATE authority SET allowed=0');
  assert.equal(fenced(a,{...receipt,id:2},receipt,11),false);assert.equal(count(b),1);
}));
test('expiry observed inside transaction rolls back effect',()=>fixture((a,b)=>{
  let clock=19;
  assert.equal(fenced(a,receipt,receipt,()=>clock,{interleave:()=>{clock=20;}}),false);
  assert.equal(count(b),0);
}));
test('abort leaves no effect; same receipt can retry',()=>fixture((a,b)=>{
  assert.equal(fenced(a,receipt,receipt,10,{abort:true}),false);assert.equal(count(b),0);
  assert.equal(fenced(a,receipt,receipt,10),true);assert.equal(count(b),1);
}));
