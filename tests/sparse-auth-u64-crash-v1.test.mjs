import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const MAX=(1n<<64n)-1n;
function encode(v) {
  if(typeof v!=='bigint'||v<0n||v>MAX) throw new RangeError('u64');
  const b=Buffer.alloc(8); b.writeBigUInt64BE(v); return b;
}
function decode(b) {
  if(!(b instanceof Uint8Array)||b.length!==8) throw new RangeError('u64 bytes');
  return Buffer.from(b).readBigUInt64BE();
}
const values=[0n,1n,(1n<<63n)-1n,1n<<63n,MAX-1n,MAX];
function fixture(fn) {
  const dir=mkdtempSync(join(tmpdir(),'auth-u64-')), path=join(dir,'db');
  try { fn(path); } finally { rmSync(dir,{recursive:true,force:true}); }
}
function open(path) {
  const db=new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  return db;
}
test('u64 canonical blobs round trip and order across sign boundary',()=>fixture(path=>{
  const db=open(path);
  try {
    db.exec("CREATE TABLE v(x BLOB PRIMARY KEY CHECK(typeof(x)='blob' AND length(x)=8)) STRICT");
    for(const v of [...values].reverse()) db.prepare('INSERT INTO v VALUES(?)').run(encode(v));
    assert.deepEqual(db.prepare('SELECT x FROM v ORDER BY x').all().map(r=>decode(r.x)),values);
    for(const a of values) for(const b of values) {
      assert.equal(Math.sign(Buffer.compare(encode(a),encode(b))),a<b?-1:a>b?1:0);
      assert.equal(db.prepare('SELECT ? < ? AS lt').get(encode(a),encode(b)).lt,Number(a<b));
    }
    for(const v of [-1n,MAX+1n,1,'1']) assert.throws(()=>encode(v),RangeError);
    for(const v of [null,new Uint8Array(7),new Uint8Array(9)]) assert.throws(()=>decode(v),RangeError);
    assert.throws(()=>db.prepare('INSERT INTO v VALUES(?)').run(Buffer.alloc(7)));
  } finally { db.close(); }
}));
const child=`import {DatabaseSync} from 'node:sqlite';
const [path,stage]=process.argv.slice(1);
const db=new DatabaseSync(path);
db.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE;');
const result=db.prepare('DELETE FROM floors WHERE version=?').run(Buffer.from('ffffffffffffffff','hex'));
if(result.changes!==1) process.exit(91);
if(stage==='deleted') process.kill(process.pid,'SIGKILL');
db.exec('INSERT INTO receipts VALUES(1)');
if(stage==='receipt') process.kill(process.pid,'SIGKILL');
db.exec('COMMIT');
process.kill(process.pid,'SIGKILL');`;
for(const stage of ['deleted','receipt','committed']) test('process kill at '+stage,()=>fixture(path=>{
  const db=open(path);
  db.exec("CREATE TABLE floors(version BLOB NOT NULL CHECK(length(version)=8)) STRICT; CREATE TABLE receipts(id INTEGER PRIMARY KEY) STRICT;");
  db.prepare('INSERT INTO floors VALUES(?)').run(encode(MAX)); db.close();
  const p=spawnSync(process.execPath,['--input-type=module','-e',child,path,stage],{timeout:10000});
  assert.equal(p.signal,'SIGKILL',String(p.stderr));
  const recovered=open(path);
  try {
    assert.equal(recovered.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    const f=recovered.prepare('SELECT version FROM floors').get();
    assert.equal(f?decode(f.version):null,stage==='committed'?null:MAX);
    assert.equal(recovered.prepare('SELECT count(*) AS n FROM receipts').get().n,stage==='committed'?1:0);
  } finally { recovered.close(); }
}));
