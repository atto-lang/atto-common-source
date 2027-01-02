import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {planLibraryImports,planCompilerImports,readLibraryTree} from '../src/library-layers.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const manifest=JSON.parse(readFileSync(new URL('../contracts/library-layers-v1.json',import.meta.url)));
const tree=readLibraryTree(root);
const plan=(profile,units,grants)=>planLibraryImports(manifest,tree,profile,units,grants);
const mem='stdlib/core/mem.atto', arena='stdlib/alloc/arena.atto', io='stdlib/std/io.atto';

test('freestanding profiles reject upward imports and untrusted grants',()=>{
  assert.deepEqual(plan('core',[mem]),{profile:'core',ordered:[mem],required:[],execution:'NOT_EXECUTED'});
  for(const profile of ['__proto__','unknown',null])assert.throws(()=>plan(profile,[mem]),/E_LIBRARY_LAYER/);
  assert.throws(()=>plan('core',[mem,arena]),/E_LIBRARY_LAYER/);
  assert.throws(()=>plan('alloc',[io],['allocator']),/E_LIBRARY_LAYER/);
  assert.throws(()=>plan('core',[mem],['allocator']),/E_LIBRARY_CAPABILITY/);
  assert.throws(()=>plan('alloc',[arena],['os.stdio']),/E_LIBRARY_CAPABILITY/);
  assert.throws(()=>plan('std',['stdlib/core/../std/io.atto']),/E_LIBRARY_IMPORT/);
  assert.throws(()=>plan('std',[io],['os.stdio','os.stdio']),/E_LIBRARY_MANIFEST/);
});

test('explicit grants and transitive closure precede lowering',()=>{
  assert.throws(()=>plan('alloc',[arena]),/missing allocator/);
  assert.deepEqual(plan('alloc',[arena,mem],['allocator']).ordered,[mem,arena]);
  assert.throws(()=>plan('std',[io],['allocator']),/missing os.stdio/);
  assert.deepEqual(plan('std',[io],['os.stdio']).required,['os.stdio']);
  const buffer='stdlib/std/buffer.atto';
  assert.throws(()=>plan('std',[buffer]),/missing allocator/);
  assert.deepEqual(plan('std',['stdlib/core/byte_ops.atto']).required,[]);
  assert.deepEqual(plan('std',[buffer,io],['allocator','os.stdio']).required,['allocator','os.stdio']);
});

test('compiler selection does not bypass structural or evidence validation',()=>{
  const altered=structuredClone(manifest);
  altered.proof.backendParityVerified=true;
  assert.throws(()=>planLibraryImports(altered,tree,'core',[mem]),/E_LIBRARY_EVIDENCE/);
  const bad={files:{...tree.files,[mem]:'import "stdlib/std/io.atto";\n'+tree.files[mem]}};
  assert.throws(()=>planLibraryImports(manifest,bad,'core',[mem]),/E_LIBRARY_/);
});

test('compiler admission requires pinned eligibility and every adopted dependency',()=>{
  const upstream={commit:'a'.repeat(40),tree:'b'.repeat(40)};
  const selection={schema:'atto.stdlib.profile-selection.v1',backend:'js',upstream,
    execution:'NOT_EXECUTED',sources:[arena,mem,io]};
  const lock={version:1,upstream,units:[{source:arena},{source:mem}]};
  const run=(s,l)=>planCompilerImports(manifest,tree,'alloc',[arena],['allocator'],'js',s,l);
  assert.deepEqual(run(selection,lock).ordered,[mem,arena]);
  for(const change of [{backend:'hdl'},{execution:'PASS'},{sources:[mem]},
    {upstream:{...upstream,tree:'f'.repeat(40)}}])
    assert.throws(()=>run({...selection,...change},lock),/E_LIBRARY_PROFILE/);
  for(const units of [[],[{source:arena}],[...lock.units,{source:arena}]])
    assert.throws(()=>run(selection,{...lock,units}),/E_LIBRARY_PROFILE/);
});
