// Exact portable guest, actual compiler output. No host planner substitution.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
const [mode,compiler,kind='planner',...extra]=process.argv.slice(2);
assert.ok(['llvm','cranelift'].includes(mode)&&compiler&&!extra.length&&['planner','retry'].includes(kind));
const retry=kind==='retry';
const expected=retry?'284e2c7bddd2a86822e9a2ae368104d7461f1736':'bc4eee426239a579468023066c6d5cf3690f577a';
const raw=readFileSync(new URL(retry?'../fixtures/reconcile-retry-v1/smoke.atto':'../fixtures/reconcile-policy-v1/smoke.atto',import.meta.url));
const digest=b=>createHash('sha256').update(b).digest('hex');
assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),expected);
const source=new TextDecoder('utf-8',{fatal:true}).decode(raw);
const negative=retry?source.replace('reconcile_retry_decision(1, 2, 0, 0, 0)','reconcile_retry_decision(true, 2, 0, 0, 0)'):source.replace('reconcile_action(2, 1, 0, 0, 2)','reconcile_action(true, 1, 0, 0, 2)');
assert.notEqual(source,negative);
const dir=mkdtempSync(join(tmpdir(),'atto-native-reconcile-'));
const run=(cmd,args)=>{const r=spawnSync(cmd,args,{timeout:120000,maxBuffer:8*1024*1024});assert.ifError(r.error);assert.equal(r.signal,null,'terminated by signal');return r};
const ok=r=>assert.equal(r.status,0,r.stderr.toString());
try{
  const input=join(dir,'smoke.atto'),bad=join(dir,'wrong-type.atto');
  writeFileSync(input,raw);writeFileSync(bad,negative);
  if(mode==='llvm'){
    const ir=join(dir,'smoke.ll'),ir2=join(dir,'again.ll'),badIR=join(dir,'bad.ll');
    ok(run(resolve(compiler),[input,'-o',ir,'--emit-llvm']));
    ok(run(resolve(compiler),[input,'-o',ir2,'--emit-llvm']));
    assert.deepEqual(readFileSync(ir),readFileSync(ir2),'deterministic emitted LLVM IR');
    const results=[];
    for(const opt of ['-O0','-O2']){
      const exe=join(dir,'guest'+opt);
      ok(run('clang',['-x','ir',opt,'-o',exe,ir]));
      const bytes=readFileSync(exe);assert.equal(bytes.subarray(0,4).toString('hex'),'7f454c46');
      assert.equal(run(exe,[]).status,42,'native guest exit');
      results.push({opt,artifactSha256:digest(bytes),guestResult:42});
    }
    const rejected=run(resolve(compiler),[bad,'-o',badIR,'--emit-llvm']);
    assert.notEqual(rejected.status,0);assert.ok(rejected.stderr.length);
    assert.equal(existsSync(badIR),false);
    console.log(JSON.stringify({mode,kind,fixture:expected,irSha256:digest(readFileSync(ir)),results,negativeRejected:true,diagnostic:rejected.stderr.toString()}));
  }else{
    const ir=run(resolve(compiler),['ir',input]);ok(ir);assert.ok(ir.stdout.length);
    const result=run(resolve(compiler),['run',input]);ok(result);assert.equal(result.stdout.toString().trim(),'42');
    const rejected=run(resolve(compiler),['run',bad]);
    assert.equal(rejected.status,1);assert.equal(rejected.stdout.length,0);assert.ok(rejected.stderr.length);
    console.log(JSON.stringify({mode,kind,fixture:expected,profile:'trusted-native-jit',clifSha256:digest(ir.stdout),guestResult:42,negativeRejected:true,diagnostic:rejected.stderr.toString()}));
  }
}finally{rmSync(dir,{recursive:true,force:true});}
