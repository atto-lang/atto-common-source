import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Isolated SQLite transaction fixture. Authentication and expiry are trusted inputs,
// not implemented here. Small integer fixtures do not define a u64 storage encoding.
function fixture(fn) {
  const dir=mkdtempSync(join(tmpdir(),'atto-auth-'));
  const path=join(dir,'auth.db');
  const a=new DatabaseSync(path), b=new DatabaseSync(path);
  try {
    a.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=0;');
    b.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=0;');
    a.exec(`CREATE TABLE floors(partition INTEGER, scope INTEGER, generation INTEGER,
      cursor INTEGER, policy INTEGER, version INTEGER, PRIMARY KEY(partition,scope));
      CREATE TABLE receipts(id INTEGER PRIMARY KEY);
      INSERT INTO floors VALUES(1,2,3,4,5,6);`);
    fn(a,b,path);
  } finally {a.close();b.close();rmSync(dir,{recursive:true,force:true});}
}
function reclaim(db,r,{abort=false,interleave=()=>{}}={}) {
  if(!r.authenticated||!r.expired||!r.current) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const seen=db.prepare('SELECT id FROM receipts WHERE id=?').get(r.id);
    if(seen){db.exec('ROLLBACK');return false;}
    const result=db.prepare(`DELETE FROM floors WHERE partition=? AND scope=? AND generation=?
      AND cursor=? AND policy=? AND version=?`).run(r.partition,r.scope,r.generation,r.cursor,r.policy,r.version);
    if(result.changes!==1){db.exec('ROLLBACK');return false;}
    interleave();
    db.prepare('INSERT INTO receipts VALUES(?)').run(r.id);
    if(abort){db.exec('ROLLBACK');return false;}
    db.exec('COMMIT');return true;
  } catch(e){db.exec('ROLLBACK');throw e;}
}
const record={id:7,partition:1,scope:2,generation:3,cursor:4,policy:5,version:6,authenticated:true,expired:true,current:true};
const floor=db=>db.prepare('SELECT version FROM floors').get()?.version;
const receipts=db=>db.prepare('SELECT count(*) AS n FROM receipts').get().n;
const revoke=db=>db.exec('UPDATE floors SET cursor=5,version=7 WHERE partition=1 AND scope=2');

test('revocation commits first: old reclamation cannot delete newer floor',()=>fixture((a,b)=>{
  revoke(b);assert.equal(reclaim(a,record),false);assert.equal(floor(b),7);assert.equal(receipts(b),0);
}));
test('reclamation commits first: second writer is excluded; replay cannot remove replacement',()=>fixture((a,b,path)=>{
  assert.equal(reclaim(a,record,{interleave:()=>{
    assert.equal(floor(b),6);assert.equal(receipts(b),0);
    assert.throws(()=>revoke(b),/locked/i);
  }}),true);
  assert.equal(floor(b),undefined);assert.equal(receipts(b),1);
  b.exec('INSERT INTO floors VALUES(1,2,3,5,5,7)');
  assert.equal(reclaim(a,record),false);assert.equal(floor(b),7);
  const reopened=new DatabaseSync(path);
  try{assert.equal(receipts(reopened),1);assert.equal(floor(reopened),7);}finally{reopened.close();}
}));
test('aborted removal publishes neither deletion nor receipt',()=>fixture((a,b)=>{
  assert.equal(reclaim(a,record,{abort:true}),false);assert.equal(floor(b),6);assert.equal(receipts(b),0);
}));
test('binding and trust mismatches leave state intact',()=>fixture((a,b)=>{
  for(const key of ['partition','scope','generation','cursor','policy','version']){
    assert.equal(reclaim(a,{...record,[key]:record[key]+1}),false);
    assert.equal(floor(b),6);assert.equal(receipts(b),0);
  }
  for(const key of ['authenticated','expired','current']){
    assert.equal(reclaim(a,{...record,[key]:false}),false);
    assert.equal(floor(b),6);assert.equal(receipts(b),0);
  }
}));
