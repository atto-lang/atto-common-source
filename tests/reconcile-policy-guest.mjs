// Real compiler-generated ESM and Wasm tests, not a host implementation of the guest.
import assert from 'node:assert/strict';
import {readFileSync,existsSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [mode,compiler,kind='planner',...extra]=process.argv.slice(2);
assert.ok(compiler&&extra.length===0&&(mode==='js'||mode==='rs-wasm')&&(kind==='planner'||kind==='retry'));
assert.ok(kind==='planner'||mode==='rs-wasm','use dedicated generated-JS retry harness');
const retry=kind==='retry';
const expected=retry?'284e2c7bddd2a86822e9a2ae368104d7461f1736':'bc4eee426239a579468023066c6d5cf3690f577a';
const raw=readFileSync(new URL(retry?'../fixtures/reconcile-retry-v1/smoke.atto':'../fixtures/reconcile-policy-v1/smoke.atto',import.meta.url));
const blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
assert.equal(blob(raw),expected);
const source=new TextDecoder('utf-8',{fatal:true}).decode(raw);
const negative=retry?source.replace('reconcile_retry_decision(1, 2, 0, 0, 0)','reconcile_retry_decision(true, 2, 0, 0, 0)'):source.replace('reconcile_action(2, 1, 0, 0, 2)','reconcile_action(true, 1, 0, 0, 2)');
assert.notEqual(negative,source);
function oracle(d,r,s,t,c){
  const occupied=r+s+t,live=r+s;
  if([d,r,s,t,c].some(n=>n<0n)||d>c||occupied>c)return -2n;
  if(live>d)return -1n;
  if(live<d)return occupied===c?2n:1n;
  return s+t===0n?0n:2n;
}
if(mode==='js'){
  const {compileProgramV2,compileToProgramIRV2,compileProgramIRV2}=await import(pathToFileURL(resolve(compiler)).href);
  const ir=compileToProgramIRV2(source);
  const esm=compileProgramV2(source);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm,'checked IR roundtrip');
  const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
  assert.equal(guest.main(),42n);
  assert.equal(typeof guest.reconcile_action,'function');
  let count=0;
  for(const vals of [[-1n,0n,1n,2n,3n,4n],[-9223372036854775808n,-1n,0n,1n,2n,9223372036854775806n,9223372036854775807n]])
    for(const d of vals)for(const r of vals)for(const s of vals)for(const t of vals)for(const c of vals){
      assert.equal(guest.reconcile_action(d,r,s,t,c),oracle(d,r,s,t,c),[d,r,s,t,c].join(','));
      count++;
    }
  assert.equal(count,24583);
  assert.throws(()=>compileProgramV2(negative),/error:/i,'wrong argument type must reject');
  console.log(JSON.stringify({mode,fixture:blob(raw),generatedSha256:createHash('sha256').update(esm).digest('hex'),guestResult:'42',comparisons:count,negativeRejected:true}));
}else{
  const dir=mkdtempSync(join(tmpdir(),'atto-reconcile-'));
  try{
    const input=join(dir,'smoke.atto'),output=join(dir,'smoke.wasm');
    writeFileSync(input,raw);
    const invoke=(src,dst)=>spawnSync(resolve(compiler),[src,'-o',dst],{encoding:'utf8',timeout:120000,maxBuffer:1024*1024});
    const compiled=invoke(input,output);
    assert.ifError(compiled.error);
    assert.equal(compiled.status,0,compiled.stderr||compiled.stdout);
    const bytes=readFileSync(output);
    assert.ok(WebAssembly.validate(bytes));
    const module=new WebAssembly.Module(bytes);
    assert.deepEqual(WebAssembly.Module.imports(module),[],'pure guest must not require host functions');
    const guest=new WebAssembly.Instance(module,{});
    const value=guest.exports.main();
    assert.ok(value===42n||value===42,'actual compiled guest result must be 42');
    const neg=join(dir,'wrong-type.atto'),bad=join(dir,'wrong-type.wasm');
    writeFileSync(neg,negative);
    const failed=invoke(neg,bad);
    assert.ifError(failed.error);
    assert.equal(failed.status,1,'compiler must reject source (not merely CLI error)');
    assert.ok((failed.stderr||failed.stdout).trim(),'expected compiler diagnostic');
    assert.equal(existsSync(bad),false,'no artifact on rejection');
    console.log(JSON.stringify({mode,kind,fixture:blob(raw),generatedSha256:createHash('sha256').update(bytes).digest('hex'),guestResult:String(value),negativeRejected:true,diagnostic:failed.stderr||failed.stdout}));
  }finally{rmSync(dir,{recursive:true,force:true});}
}
