// Run against trusted local compiler checkouts. No guest execution.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const [js,hdl,index,jsSha,hdlSha]=process.argv.slice(2);
const cases=[
  ['',null],['/* rt fail; throw!x; */',null],['// rt fail;\n',null],
  ['rt fail;', 'E_REMOVED_RT_FAIL'],['rt /* gap */ fail;', 'E_REMOVED_RT_FAIL'],
  ...['throw!x','raise!x','panic!x','copy!!x','trap!?x'].map(x=>[x+';', 'E_BANG_KEYWORD_WHITESPACE'])
];
const requests=[];
for (const [backend,root,target,sha] of [['js',js,'esm',jsSha],['hdl',hdl,'systemverilog',hdlSha]]) {
  assert.match(sha,/^[a-f0-9]{40}$/);
  for(const [i,[statement,code]] of cases.entries()){
    const source='fnc main() : int {\r\n/* 🌊 */ '+statement+' return 1; }';
    const unit='fixture/'+i+'.atto';
    const result=spawnSync(process.execPath,[join(root,'bin/diagnostics-v3.mjs'),unit,sha],
      {input:source,encoding:'utf8',timeout:15000});
    assert.equal(result.status,code ? 1 : 0,result.stderr);
    const report=JSON.parse(result.stdout);
    const expected={backend,unit,compiler:'atto-source.'+backend,compiler_version:'diagnostics-v3',
      compiler_git_sha:sha,target,source_sha256:createHash('sha256').update(source).digest('hex')};
    for(const [key,value] of Object.entries(expected)) assert.equal(report[key],value);
    assert.equal(report.schema,'atto-compiler-diagnostics-v3');
    assert.equal(report.outcome,code?'rejected':'accepted');
    assert.deepEqual(report.diagnostics.map(d=>d.code),code?[code]:[]);
    if(code){
      // The HDL scanner blames "fail". JS blames the start of the removed pair.
      const col=backend==='hdl'&&code==='E_REMOVED_RT_FAIL'?9+statement.indexOf('fail'):9;
      assert.deepEqual(report.diagnostics[0].position,{line:2,col});
    }
    requests.push({expected,source,report});
  }
}
const tmp=mkdtempSync(join(tmpdir(),'atto-v3-'));
try {
  const db=join(tmp,'history.db');
  const run=(args,rows=[],status=0)=>{
    const result=spawnSync(index,['diagnostics',...args],{
      input:rows.map(x=>JSON.stringify(x)).join('\n'),encoding:'utf8',timeout:15000});
    assert.equal(result.status,status,result.stderr);
    if (!status) return JSON.parse(result.stdout);
    assert.match(result.stderr,/unregistered/);
  };
  assert.equal(run(['audit'],requests).diagnostics_checked,14);
  assert.equal(run(['import',db],requests).reports_added,20);
  for(const backend of ['js','hdl']){
    for(const code of ['E_REMOVED_RT_FAIL','E_BANG_KEYWORD_WHITESPACE']){
      const rows=run(['history',db,code,'--backend',backend]).history;
      assert.equal(rows.length,code==='E_REMOVED_RT_FAIL'?2:5);
      for(const {inspection} of rows){
        assert.equal(inspection.compiler_identity.backend,backend);
        assert.equal(inspection.catalog_entries[0].definition.code,code);
      }
    }
  }
  const mutant=structuredClone(requests[3]);
  mutant.report.diagnostics[0].code='E_UNKNOWN_TEST_ONLY';
  run(['audit'],[mutant],1);
  assert.equal(run(['import',db],[mutant]).reports_added,1);
  assert.equal(run(['history',db,'E_UNKNOWN_TEST_ONLY']).history[0].inspection.catalog_entries[0].status,'unregistered');
  console.log('20 native outcomes, 14 checked codes and positions, strict/lenient controls passed');
} finally {rmSync(tmp,{recursive:true,force:true});}
