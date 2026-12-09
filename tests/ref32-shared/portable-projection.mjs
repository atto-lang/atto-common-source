// Preserve all portable operation outcomes. Only the specific 12-bit
// terminal-generation refusal is excluded: Rust uses u64 generations.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
const [input,expected,outInput,outExpected]=process.argv.slice(2);
const a=readFileSync(input,'utf8').trimEnd().split('\n');
const b=readFileSync(expected,'utf8').trimEnd().split('\n');
assert.equal(a.length,30458);assert.equal(a.length,b.length);
let omitted=0;
const rows=[],results=[];
for(let i=0;i<a.length;i++){
  if(a[i]==='A 3 0 15 62'){
    assert.equal(b[i],'0');omitted++;continue;
  }
  rows.push(a[i]);
  results.push(a[i].startsWith('A ')?(b[i]==='0'?'0':'1'):b[i]);
}
assert.equal(omitted,1);assert.equal(rows.length,30457);
writeFileSync(outInput,rows.join('\n')+'\n');
writeFileSync(outExpected,results.join('\n')+'\n');
console.log('PORTABLE_ARENA_ROWS '+rows.length+' ENCODING_SPECIFIC_EXCLUSIONS '+omitted);
