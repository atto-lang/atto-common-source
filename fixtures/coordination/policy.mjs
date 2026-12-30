// Execute the actual shared module, including overflow boundaries.
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const {compileProgramV2}=await import(pathToFileURL(resolve(process.argv[2],'src/program-v2.mjs')));
const source=readFileSync(new URL('../../stdlib/std/transaction_policy.atto',import.meta.url),'utf8');
const dir=mkdtempSync(join(tmpdir(),'atto-policy-'));
try {
  const file=join(dir,'policy.mjs');
  writeFileSync(file,compileProgramV2(source));
  const {transaction_policy:p}=await import(pathToFileURL(file));
  const max=(1n<<63n)-1n;
  const values=[-max-1n,-1n,0n,1n,2n,10n,max-1n,max];
  let checks=0;
  for(const a of values) for(const b of values) for(const n of values){
    assert.equal(p.may_transfer(a,b,n),n>0n && a-n>=0n && b>=0n && b+n<=max);
    checks++;
  }
  const flags=[false,true];
  for(const present of flags) for(const same of flags) for(const commit of flags)
    for(const abort of flags) for(const rev of [-1n,0n,1n,max]){
      let expected=-1n;
      if(!present&&!commit&&!abort&&rev===0n)expected=0n;
      if(present&&same&&commit!==abort&&rev>0n)expected=commit?rev:-2n;
      assert.equal(p.resolve_receipt(present,same,commit,abort,rev),expected);
      checks++;
    }
  console.log('Compiled transaction policy checks passed',checks);
} finally {rmSync(dir,{force:true,recursive:true});}
