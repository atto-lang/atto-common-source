import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compareCanonicalStdlibBytes as compare} from '../src/canonical-stdlib-bytes.mjs';
const manifest=JSON.parse(readFileSync(new URL('../contracts/canonical-stdlib-v1.json',import.meta.url)));
const filename='stdlib/core/identity.atto';
const source=readFileSync(new URL('../stdlib/core/identity.atto',import.meta.url));
const targetNames=["atto","cranelift","forge","graal","hdl","java","js","llvm","net","realtime","rs","wasm"];
const canonical=()=>Object.fromEntries(manifest.sources.map(s=>[s.path,readFileSync(new URL('../'+s.path,import.meta.url))]));
const replicas=()=>Object.fromEntries(targetNames.map(b=>[b,canonical()]));
const denied=f=>assert.throws(f,/E_STDLIB_/);

test('ten canonical .atto modules are SHA-pinned, never a .ores alias',()=>{
 assert.equal(manifest.status,'CANDIDATE_NOT_COMPILED');
 assert.equal(manifest.sourcePolicy,'CANONICAL_ATTO_BYTES_ONLY');
 assert.deepEqual(manifest.sources.map(s=>s.path),[
   'stdlib/alloc/byte_region.atto','stdlib/core/borrow_ranges.atto',
   'stdlib/core/byte_bounds.atto','stdlib/core/byte_ops.atto',
   'stdlib/core/identity.atto','stdlib/core/io.atto','stdlib/core/measure.atto','stdlib/core/size_math.atto','stdlib/core/u32_endian.atto',
   'stdlib/std/buffer.atto'
 ]);
 const bounds=readFileSync(new URL('../stdlib/core/byte_bounds.atto',import.meta.url));
 assert.equal(bounds.byteLength,718);
 assert.equal(createHash('sha256').update(bounds).digest('hex'),'a6bfcafbba814ff6d28a84147f5300b18d3d47b04f93bc95501829a0d5368a8f');
 const endian=readFileSync(new URL('../stdlib/core/u32_endian.atto',import.meta.url));
 assert.equal(endian.byteLength,944);
 assert.equal(createHash('sha256').update(endian).digest('hex'), '68c318400ae3d94689ae81d0fd6bf0e29f54990def2ddd859732a2fd9825090c');
 const bufferSource=readFileSync(new URL('../stdlib/std/buffer.atto',import.meta.url));
 assert.equal(bufferSource.byteLength,4388);
 assert.equal(createHash('sha256').update(bufferSource).digest('hex'),'59778cc7095a270167e84938668e304b9e4fb98ae8ea82622a7103e1ff0c38e8');
 assert.equal(source.byteLength,55);
 assert.equal(manifest.sources.find(s=>s.path===filename).sha256,'bed9da0b8cc8c9bee0e6e7fe302df1a1b2734699fd220f59af8a52ac67c18688');
 assert.equal(readFileSync(new URL('../stdlib/core/identity.atto',import.meta.url),'utf8'),
  'pub fnc identity(int value) -> int {\n  return value;\n}\n');
});

test('all eleven supplied backend copies are byte-identical without any compiler claim',()=>{
 const res=compare(manifest,canonical(),replicas());
 assert.equal(res.sourceByteIdentical,true);
 assert.equal(res.evidence,'SUPPLIED_BYTES_ONLY');
 assert.equal(res.compilationExecuted,false);
 assert.equal(res.guestParityCertified,false);
 assert.equal(res.releaseAuthorized,false);
 assert.deepEqual(Object.keys(res.backendSha256),targetNames);
});
test('every backend rejects one-byte mutation, and newline changes are not normalized',()=>{
 for(const backend of targetNames) {
   const c=replicas();c[backend][filename][2]^=1;denied(()=>compare(manifest,canonical(),c));
   const crlf=replicas();
   crlf[backend][filename]=Buffer.from(source.toString('utf8').replaceAll('\n','\r\n'),'utf8');
   denied(()=>compare(manifest,canonical(),crlf));
 }
});
test('missing backend, missing source, and additional or stale entries fail closed',()=>{
 for(const backend of targetNames){
   const c=replicas();delete c[backend];denied(()=>compare(manifest,canonical(),c));
 }
 const c=replicas();delete c.llvm[filename];denied(()=>compare(manifest,canonical(),c));
 const extra=replicas();extra.java['stdlib/core/malicious.atto']=Buffer.from(source);
 denied(()=>compare(manifest,canonical(),extra));
 const bad=structuredClone(manifest);bad.sources[0].sha256='0'.repeat(64);
 denied(()=>compare(bad,canonical(),replicas()));
});
test('bad UTF-8, source BOM and missing trailing newline cannot masquerade as canonical',()=>{
 for(const bytes of [Uint8Array.from([0xc0,0xaf]), Buffer.from('\ufeff'+source.toString('utf8')),
   Buffer.from(source.toString('utf8').trimEnd())]){
   const c=canonical();c[filename]=bytes;
   denied(()=>compare(manifest,c,replicas()));
 }
});
test('false evidence labels and unsafe source paths cannot claim eleven-backend execution',()=>{
 for(const mutate of [
   m=>m.targets[0].execution='PASS',
   m=>m.targets.pop(),
   m=>m.sources[0].path='../../secret.ores',
   m=>m.sourcePolicy='ACCEPT_ORES_FILES',
   m=>m.extra=true,
   m=>Object.defineProperty(m,'hidden',{value:'x'}),
 ]){const m=structuredClone(manifest);mutate(m);denied(()=>compare(m,canonical(),replicas()));}
});

test('matching BOM bytes and corresponding manifest hash still fail closed',()=>{
 const bom=Buffer.from('\ufeff'+source.toString('utf8'),'utf8');
 const m=structuredClone(manifest);
 m.sources.find(s=>s.path===filename).bytes=bom.byteLength;
 m.sources.find(s=>s.path===filename).sha256=createHash('sha256').update(bom).digest('hex');
 const c=canonical(); c[filename]=Buffer.from(bom);
 const replicasWithBom=replicas();
 for(const b of targetNames) replicasWithBom[b][filename]=Buffer.from(bom);
 denied(()=>compare(m,c,replicasWithBom));
});

test('portable library statements use do and explicit set arrows', async () => {
  const {readdirSync} = await import('node:fs');
  const root = new URL('../stdlib/', import.meta.url);
  for (const file of readdirSync(root, {recursive:true}).filter(f=>f.endsWith('.atto'))) {
    const code = readFileSync(new URL(file,root),'utf8').replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*/g,' ');
    assert.doesNotMatch(code, /(?:^|[;{}]|\b(?:do|else)\b)\s*[a-zA-Z_]\w*\s*(?:=(?![=>])|[-+*/]=)/m, file);
    assert.doesNotMatch(code, /(?:^|[;{}]|\belse\b)\s*(?:if|elif|unless|ifnot)\b[^;{}]*?\bthen\b/m, file);
  }
});

test('direct Java and Graal require separate complete byte inventories',()=>{
 for(const target of ['java','graal']){
   const missing=replicas();
   delete missing[target];
   denied(()=>compare(manifest,canonical(),missing));
   const changed=replicas();
   changed[target][filename]=Buffer.concat([source,Buffer.from(' ')]);
   denied(()=>compare(manifest,canonical(),changed));
 }
});
