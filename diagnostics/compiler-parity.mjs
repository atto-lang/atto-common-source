// node compiler-parity.mjs JS_ROOT HDL_ROOT INDEX_BINARY JS_SHA HDL_SHA
// Trusted local compiler checkouts only. Adapter supplies source and identity.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [js,hdl,index,jsSha,hdlSha]=process.argv.slice(2);
const registry=JSON.parse(readFileSync(new URL('./registry.json',import.meta.url)));
const cases=[
  ['',null],['/* rt fail; throw!x; */',null],['// rt fail;\n',null],
  ['rt fail;', 'E_REMOVED_RT_FAIL'],['rt /* gap */ fail;', 'E_REMOVED_RT_FAIL'],
  ...['throw!x','raise!x','panic!x','copy!!x','trap!?x'].map(x=>[x+';', 'E_BANG_KEYWORD_WHITESPACE'])
];
const requests=[];
for(const [backend,root,entry,sha] of [['js',js,'compile',jsSha],['hdl',hdl,'compileSource',hdlSha]]){
  assert.match(sha,/^[a-f0-9]{40}$/);
  const compile=(await import(pathToFileURL(resolve(root,'src/compiler.mjs'))))[entry];
  for(const [i,[statement,expected]] of cases.entries()){
    const source='fnc main() : int { '+statement+' return 1; }';
    const diagnostics=[];
    if(expected===null) assert.ok(compile(source));
    else {
      assert.ok(registry.definitions.some(d=>d.code===expected));
      assert.throws(()=>compile(source),e=>{
        assert.equal(e.code,expected,backend+' '+statement+' '+e.message);
        diagnostics.push({code:e.code,severity:'error',message:e.message,precision:'unknown',
          position:null,expected:null,actual:null,rule:null,fixes:[]});
        return true;
      });
    }
    const identity={backend,compiler:'atto-source.'+backend,compiler_git_sha:sha,
      compiler_version:'source-checkout',target:backend,unit:'case'+i+'.atto',
      source_sha256:createHash('sha256').update(source).digest('hex')};
    requests.push(JSON.stringify({expected:identity,source,report:{...identity,
      schema:'atto-compiler-diagnostics-v3',profile_compliance:'NOT_VERIFIED',
      outcome:expected?'rejected':'accepted',diagnostics}}));
  }
}
const dir=mkdtempSync(join(tmpdir(),'atto-bank-'));
try {
  const db=join(dir,'history.sqlite');
  const run=(args,input)=>JSON.parse(execFileSync(index,['diagnostics',...args],{input}));
  assert.equal(run(['import',db],requests.join('\n')).reports_added,requests.length);
  for(const code of new Set(cases.map(c=>c[1]).filter(Boolean))){
    const rows=run(['history',db,code]).history;
    for(const backend of ['js','hdl']){
      const actual=rows.filter(r=>r.inspection.compiler_identity.backend===backend);
      assert.equal(actual.length,cases.filter(c=>c[1]===code).length);
      for(const {inspection} of actual){
        assert.equal(inspection.catalog_entries[0].definition.code,code);
        assert.equal(inspection.catalog_entries[0].definition.owner,'shared');
      }
    }
  }
  console.log(requests.length+' compiler outcomes checked and indexed');
} finally {rmSync(dir,{recursive:true,force:true});}
