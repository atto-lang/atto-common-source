// Pointwise arithmetic after caller validation, never a membership verifier.
// node parity.mjs /path/to/atto-source.js /path/to/atto-mini
import {writeFileSync,readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const [js, mini] = process.argv.slice(2);
const {compileAttoScalarV1} = await import(pathToFileURL(resolve(js,'src/atto-scalar-v1.mjs')));
const source=readFileSync(new URL('./quorum_margin.atto',import.meta.url),'utf8');
const guest=await import('data:text/javascript,'+encodeURIComponent(compileAttoScalarV1(source)));
const cases=[];
for(let n=1n;n<=128n;n++)for(let v=0n;v<=n;v++)cases.push([n,v]);
const max=(1n<<63n)-1n;
for(const n of [max-1n,max])for(const v of [0n,n/2n,n/2n+1n,n])cases.push([n,v]);
const expected=cases.map(([n,v])=>{
  const result=guest.main(n,v);
  assert.equal(result,2n*v-n);
  assert.equal(result>0n,v>n/2n);
  return result;
});
console.log('JS scalar checks passed',cases.length);
if(mini==='--js-only'){console.log('Mini native checks NOT_EXECUTED');process.exit(0)}
assert.ok(mini,'provide the Mini executable for native parity');
const work=mkdtempSync(join(tmpdir(),'atto-margin-'));
try {
  const obj=join(work,'guest.o'),bin=join(work,'check');
  writeFileSync(obj,execFileSync(mini,["emit-object"],{input:source}));
  execFileSync('cc',['-std=c11','-Wall','-Werror',fileURLToPath(new URL('./quorum_margin.c',import.meta.url)),obj,'-o',bin]);
  const input=cases.map(row=>row.join(' ')).join('\n')+'\n';
  const actual=execFileSync(bin,[],{input,encoding:'utf8'}).trim().split('\n').map(BigInt);
  assert.deepEqual(actual,expected);
  console.log('Mini native scalar checks passed',actual.length);
} finally {
  rmSync(work,{recursive:true,force:true});
}
