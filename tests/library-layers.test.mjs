import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLibraryLayers, inspectAtto, lexAtto, readLibraryTree } from '../src/library-layers.mjs';
import { readFileSync, mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const id='stdlib/core/identity.atto', al='stdlib/alloc/pool.atto', st='stdlib/std/file.atto';
const entry=(path,layer,imports=[],capabilities=['pure'])=>({
  path,layer,imports,capabilities,execution:'NOT_EXECUTED'
});
const manifest=()=>({schema:'atto.library.layers.v1',status:'CANDIDATE_NOT_EXECUTED',
  sources:[entry(id,'core')],proof:{
    compiledGuestCases:0,freestandingImageLinked:false,backendParityVerified:false}
});
const sources=()=>({files:{[id]:'pub fnc identity(int value) -> int { return value; }\n'}});
const add=(m,s,path,layer,imports,body,caps=['pure'])=>{
  m.sources.push(entry(path,layer,imports,caps));s.files[path]=body;
};
const check=(m,s)=>validateLibraryLayers(m,s);
const denied=(code,fn)=>assert.throws(fn,new RegExp('^TypeError: '+code+':'));

test('actual checked-in canonical source is covered; structural validation never certifies guest',()=>{
  // Use the checked-in manifest, not a single-file expectation: new alloc/std
  // sources must be registered in this manifest before integration.
  const m=JSON.parse(readFileSync(new URL('../contracts/library-layers-v1.json',import.meta.url),'utf8'));
  const src=readLibraryTree(new URL('..',import.meta.url).pathname);
  assert.ok(m.sources.some(e=>e.path===id&&e.layer==='core'));
  assert.deepEqual(Object.keys(src.files).sort(),m.sources.map(e=>e.path).sort());
  assert.deepEqual(check(m,src),{
    structuralAdmission:true,freestandingGuestProved:false,backendParityCertified:false,
    libraryCount:m.sources.length,profiles:{core:['core'],alloc:['core','alloc'],std:['core','alloc','std'],actor:['core','alloc','actor']}
  });
});
test('all layers support downward imports without implicit OS and without false positives in strings/comments',()=>{
  const m=manifest(),s=sources();
  add(m,s,al,'alloc',[id],
    '/* stdio.out << 1; import "stdlib/std/file.atto"; */\n'+
    'import module identity from "stdlib/core/identity.atto";\n'+
    'pub fnc pool() -> int { return 1; }\n',['allocator']);
  add(m,s,st,'std',[al],
    'import module pool from "stdlib/alloc/pool.atto";\n'+
    'pub fnc show() -> int { val string literal = "extern stdio"; return 1; }\n',['os.fs']);
  assert.equal(check(m,s).libraryCount,3);
  assert.deepEqual(inspectAtto('// import "stdlib/std/file.atto";\n'+
    'pub fnc x() -> int { return 1; }','core'),[]);
  assert.equal(lexAtto('"stdio.out" /* extern */').filter(x=>x.kind==='word').length,0);
});
test('core cannot import alloc or std; alloc cannot import std (including transitive graph)',()=>{
  for(const [srcLayer,srcPath,targetPath,targetLayer] of [
    ['core',id,al,'alloc'],['core',id,st,'std'],['alloc',al,st,'std']]){
    const m=manifest(),s=sources();
    add(m,s,al,'alloc',[],'pub fnc alloc_only() -> int { return 1; }');
    add(m,s,st,'std',[],'pub fnc host() -> int { return 1; }');
    const e=m.sources.find(x=>x.path===srcPath);
    e.imports=[targetPath];
    s.files[srcPath]='import module other from "'+targetPath+'";\n'+s.files[srcPath];
    denied('E_LIBRARY_LAYER',()=>check(m,s));
  }
});
test('built-in selectors normalize to the same audited library identities',()=>{
  const m=manifest(),s=sources();
  add(m,s,al,'alloc',[id],'import module identity from "atto.core/identity";',['allocator']);
  assert.equal(check(m,s).libraryCount,2);
  s.files[id]='import module pool from "atto.alloc/pool";';
  m.sources[0].imports=[al];
  denied('E_LIBRARY_LAYER',()=>check(m,s));
  s.files[al]+='\nimport module identity from "stdlib/core/identity.atto";';
  denied('E_LIBRARY_IMPORT',()=>inspectAtto(s.files[al],'alloc'));
});
test('hosted output requires the declared stdio capability',()=>{
  const m=manifest(),s=sources();
  add(m,s,st,'std',[],'pub fnc write() { stdio.stdout.write("x"); }');
  denied('E_LIBRARY_CAPABILITY',()=>check(m,s));
  m.sources.at(-1).capabilities=['os.stdio'];
  assert.equal(check(m,s).libraryCount,2);
});
test('a library name has dots, with or without quotes',()=>{
  for(const name of ['core.io','"core.io"',"'core.io'",'"atto.core/io"'])
    assert.deepEqual(inspectAtto(`import module io from ${name};`,'std'),['stdlib/core/io.atto'],name);
  for(const name of ['core','core.','core..io','io','kernel.io','core.io.x','core/io'])
    denied('E_LIBRARY_IMPORT',()=>inspectAtto(`import module io from ${name};`,'std'));
});
test('an import may be renamed only when the unit declares a module of that name',()=>{
  assert.deepEqual(inspectAtto('import module io as core_io from "atto.core/io";\ndefine module io as end','std'),
    ['stdlib/core/io.atto']);
});
test('core may borrow an array from its caller',()=>{
  for(const src of [
    'pub fnc sum(Array<int> values): int { return values.get(0); }',
    'fnc f(int a, Array<int> values, int b): int { return b; }',
    'fnc fill(mut Array<int> values, int value): void { values.set(0, value); }',
    'fnc both(Option<int> a, mut Array<bool> left, Array<int> right): void { }',
  ]) assert.deepEqual(inspectAtto(src,'core'),[]);
});
test('forbidden hosted APIs, external hooks, implicit allocation, unsupported imports reject',()=>{
  for(const [layer,src,bad] of [
    ['core','stdio.out << 1;','E_LIBRARY_HOST'],
    ['core','using io','E_LIBRARY_HOST'],
    ['core','process.spawn()','E_LIBRARY_HOST'],
    ['core','extern fnc f();','E_LIBRARY_HOST'],
    ['core','foreign java;','E_LIBRARY_HOST'],
    ['core','new Error("oops")','E_LIBRARY_ALLOCATION'],
    ['core','Array.of(1)','E_LIBRARY_ALLOCATION'],
    ['core','Box<int> x','E_LIBRARY_ALLOCATION'],
    ['core','String name;','E_LIBRARY_ALLOCATION'],
    ['core','Array items;','E_LIBRARY_ALLOCATION'],
    ['core','let Array<int> items = f();','E_LIBRARY_ALLOCATION'],
    ['core','define class Bag as Array<int> items; end','E_LIBRARY_ALLOCATION'],
    ['core','fnc f(): Array<int> { }','E_LIBRARY_ALLOCATION'],
    ['core','fnc f(rebind Array<int> items): void { }','E_LIBRARY_ALLOCATION'],
    ['core','fnc f(take! Array<int> items): void { }','E_LIBRARY_ALLOCATION'],
    ['core','fnc f(Array<Array<int>> items): void { }','E_LIBRARY_ALLOCATION'],
    ['core','fnc f(Option<Array<int>> items): void { }','E_LIBRARY_ALLOCATION'],
    ['core','fnc f(int a): void { g(Array<int> b); }','E_LIBRARY_ALLOCATION'],
    ['core','constructor(Array<int> items) { }','E_LIBRARY_ALLOCATION'],
    ['core','fnc f(List<int> items): void { }','E_LIBRARY_ALLOCATION'],
    ['alloc','std.io.read()','E_LIBRARY_HOST'],
    ['core','std::fs.open()','E_LIBRARY_HOST'],
    ['core','java.lang.System.out','E_LIBRARY_HOST'],
    ['alloc','dotnet.System.IO.File','E_LIBRARY_HOST'],
    ['alloc','syscall(1)','E_LIBRARY_HOST'],
    ['alloc','env.get(name)','E_LIBRARY_HOST'],
    ['core','fs.exists(name)','E_LIBRARY_HOST'],
    ['alloc','stdout.print(name)','E_LIBRARY_HOST'],
    ['core','import module m from "stdlib/../std/x.atto";','E_LIBRARY_IMPORT'],
    ['core','import some_unknown;','E_LIBRARY_IMPORT'],
    ['core','import module io as core_io from "atto.core/io";','E_LIBRARY_IMPORT'],
    ['core','import module io as core_io from "atto.core/io";\ndefine module other as end','E_LIBRARY_IMPORT']
  ]) denied(bad,()=>inspectAtto(src,layer));
});
test('unmanifested sources, malformed metadata, false guest evidence, and duplicate dependencies reject',()=>{
  for(const [mutate,code] of [
    [(m,s)=>{s.files[al]='new Array<int>();'},'E_LIBRARY_INVENTORY'],
    [(m,s)=>{delete s.files[id];},'E_LIBRARY_INVENTORY'],
    [(m,s)=>{m.sources[0].layer='std';},'E_LIBRARY_MANIFEST'],
    [(m,s)=>{m.sources[0].capabilities=['os.fs'];},'E_LIBRARY_CAPABILITY'],
    [(m,s)=>{m.proof.compiledGuestCases=1;},'E_LIBRARY_EVIDENCE'],
    [(m,s)=>{m.proof.freestandingImageLinked=true;},'E_LIBRARY_EVIDENCE'],
    [(m,s)=>{m.proof.backendParityVerified=true;},'E_LIBRARY_EVIDENCE'],
    [(m,s)=>{m.sources[0].execution='PASS';},'E_LIBRARY_EVIDENCE'],
    [(m,s)=>{m.sources.push({...m.sources[0]});},'E_LIBRARY_MANIFEST'],
    [(m,s)=>{m.sources[0].imports=[id,id];},'E_LIBRARY_MANIFEST'],
    [(m,s)=>{m.extra=true;},'E_LIBRARY_MANIFEST'],
    [(m,s)=>{m.sources[0].extra=true;},'E_LIBRARY_MANIFEST'],
    [(m,s)=>{s.files['stdlib/core/../../bad.atto']='';},'E_LIBRARY_INVENTORY'],
    [(m,s)=>{m.sources[0].imports=[al];},'E_LIBRARY_IMPORT']
  ]) {const m=manifest(),s=sources();mutate(m,s);denied(code,()=>check(m,s));}
});
test('unicode valid strings and comment-like tokens cannot bypass an actual host dependency',()=>{
  assert.deepEqual(inspectAtto('pub fnc x(){ val string s="import \\"stdlib/std/a.atto\\""; return 5; }','core'),[]);
  denied('E_LIBRARY_HOST',()=>inspectAtto('/* ignored */\nstdio.out << "ok";','core'));
  denied('E_LIBRARY_SOURCE',()=>inspectAtto('/* no closing comment','core'));
  denied('E_LIBRARY_SOURCE',()=>inspectAtto('val string x = "unterminated','core'));
  denied('E_LIBRARY_IMPORT',()=>inspectAtto('import module x from "stdlib/core/identity.atto"','core'));
});

test('intra-layer imports are allowed when acyclic, but direct and indirect cycles reject',()=>{
  const m=manifest(),s=sources();
  m.sources[0].imports=[id];
  s.files[id]='import "stdlib/core/identity.atto";\n'+s.files[id];
  denied('E_LIBRARY_CYCLE',()=>check(m,s));

  const helper='stdlib/core/helper.atto';
  const two=manifest(),src=sources();
  two.sources[0].imports=[helper];
  src.files[id]='import "stdlib/core/helper.atto";\n'+src.files[id];
  add(two,src,helper,'core',[id],
    'import "stdlib/core/identity.atto";\npub fnc helper() -> int { return 1; }');
  denied('E_LIBRARY_CYCLE',()=>check(two,src));

  // Downward plus acyclic same-layer imports must stay valid.
  two.sources[0].imports=[];
  src.files[id]=sources().files[id];
  assert.equal(check(two,src).libraryCount,2);
});

test('canonical source rejects UTF-8 BOM/NUL, including lexical evasion',()=>{
  denied('E_LIBRARY_SOURCE',()=>inspectAtto('\ufeffpub fnc test() -> int { return 1; }','core'));
  denied('E_LIBRARY_SOURCE',()=>inspectAtto('pub fnc test() {\u0000 }','core'));
});

test('stdlib root cannot be swapped for a symlink',()=>{
  const root=mkdtempSync(join(tmpdir(),'atto-stdlib-layer-'));
  try {
    mkdirSync(join(root,'outside'));
    symlinkSync(join(root,'outside'),join(root,'stdlib'),'dir');
    denied('E_LIBRARY_INVENTORY',()=>readLibraryTree(root));
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});

test('freestanding core/alloc exclude actor scheduler, std excludes actor platform',()=>{
  for(const layer of ['core','alloc']){
    for(const bad of ['spawn Worker()','await task','select { }',
      'define actor Worker as end','supervisor.stop()','Channel<int> values']){
      denied('E_LIBRARY_RUNTIME',()=>inspectAtto('pub fnc f() { '+bad+'; }',layer));
    }
  }
  for(const bad of ['define actor Worker as end','supervisor.restart()',
    'ActorGroup group']){
    denied('E_LIBRARY_RUNTIME',()=>inspectAtto('pub fnc f() { '+bad+'; }','std'));
  }
  // The structural scanner must not confuse inert text with real code.
  assert.deepEqual(inspectAtto('// spawn Worker()\nlet string s = "await job";','core'),[]);
  assert.deepEqual(inspectAtto('pub fnc hosted() { await io_ready; }','std'),[]);
});

const ac='stdlib/actor/policy.atto';
test('actor layer may import core, alloc and actor; it never crosses with std in either direction',()=>{
  const m=manifest(),s=sources(),peer='stdlib/actor/peer.atto';
  add(m,s,al,'alloc',[id],'import module identity from "atto.core/identity";',['allocator']);
  add(m,s,peer,'actor',[],'pub fnc peer() -> int { return 1; }');
  add(m,s,ac,'actor',[id,al,peer],'import module identity from "atto.core/identity";\n'+
    'import module pool from "atto.alloc/pool";\nimport module peer from "atto.actor/peer";');
  assert.equal(check(m,s).libraryCount,4);
  for(const [path,layer] of [[id,'core'],[al,'alloc'],[st,'std']]){
    const n=manifest(),t=sources();
    add(n,t,al,'alloc',[],'');add(n,t,st,'std',[],'');add(n,t,ac,'actor',[],'');
    assert.equal(check(n,t).libraryCount,4);
    n.sources.find(e=>e.path===path).imports=[ac];
    t.files[path]='import module policy from "atto.actor/policy";';
    assert.throws(()=>check(n,t),new RegExp('^TypeError: E_LIBRARY_LAYER: '+layer+' cannot depend on actor'));
  }
  const n=manifest(),t=sources();
  add(n,t,st,'std',[],'');
  add(n,t,ac,'actor',[st],'import module file from "atto.std/file";');
  denied('E_LIBRARY_LAYER',()=>check(n,t));
});
test('actor layer admits actor constructs only with the actor.runtime capability and still has no host access',()=>{
  for(const construct of ['spawn Worker()','await task','define actor Worker as end','supervisor.stop()','Channel<int> values']){
    const m=manifest(),s=sources();
    add(m,s,ac,'actor',[],'pub fnc f() { '+construct+'; }');
    denied('E_LIBRARY_CAPABILITY',()=>check(m,s));
    m.sources.at(-1).capabilities=['actor.runtime'];
    assert.equal(check(m,s).libraryCount,2);
  }
  for(const bad of ['using io','stdio.out << 1;','std.fs.open()','process.exit()','extern fnc f();'])
    denied('E_LIBRARY_HOST',()=>inspectAtto(bad,'actor'));
  for(const [path,layer,cap] of [[ac,'actor','os.net'],[ac,'actor','host.scheduler'],[st,'std','actor.runtime'],[al,'alloc','actor.runtime']]){
    const m=manifest(),s=sources();
    add(m,s,path,layer,[],'',[cap]);
    denied('E_LIBRARY_CAPABILITY',()=>check(m,s));
  }
});

test('allocator effects cannot be misdeclared pure in hosted std',()=>{
  const m=manifest(),s=sources();
  add(m,s,st,'std',[],
    'pub fnc create() { return new Widget(); }');
  denied('E_LIBRARY_CAPABILITY',()=>check(m,s));
  m.sources.find(e=>e.path===st).capabilities=['allocator'];
  assert.equal(check(m,s).libraryCount,2);
});

test('nested comments and string literals never trigger phantom host/allocator effects',()=>{
  assert.deepEqual(inspectAtto(
    'pub fnc x() { val string a = "new"; val string b = "ffi"; val string c = "extern"; return 1; }',
    'core'),[]);
  assert.deepEqual(inspectAtto(
    '/* outer /* inner */ stdio.out; new Widget(); */ pub fnc x() { return 1; }',
    'core'),[]);
  assert.deepEqual(inspectAtto('/*'.repeat(64)+'*/'.repeat(64),'core'),[]);
  denied('E_LIBRARY_SOURCE',()=>inspectAtto('/* outer /* nested */','core'));
  denied('E_LIBRARY_SOURCE',()=>inspectAtto('/*'.repeat(65)+'*/'.repeat(65),'core'));
  denied('E_LIBRARY_HOST',()=>inspectAtto('/* outer /* inner */ */ stdio.out;','core'));
  denied('E_LIBRARY_RUNTIME',()=>inspectAtto('/* outer /* inner */ */ spawn Worker();','alloc'));
});
test('non-declared prototype layer names and hidden/accessor manifest metadata reject',()=>{
  for(const layer of ['constructor','toString','__proto__'])
    denied('E_LIBRARY_MANIFEST',()=>inspectAtto('pub fnc f() { return 1; }',layer));
  for(const mutate of [
    m=>Object.defineProperty(m,'hidden',{value:'opaque'}),
    m=>Object.defineProperty(m.sources[0],'extra',{value:1}),
    m=>Object.defineProperty(m.sources[0].capabilities,'hidden',{value:1}),
    m=>Object.defineProperty(m.sources[0],'status',{get(){return 'PASS'},enumerable:true}),
    m=>Object.defineProperty(m.sources[0].imports,'0',{get(){return id},enumerable:true,configurable:true})
  ]){
    const m=manifest(),s=sources();mutate(m);
    denied('E_LIBRARY_MANIFEST',()=>check(m,s));
  }
});


test('import admission requires actual keyword and punctuation tokens and literal paths',()=>{
  for(const bad of [
    'import "stdlib/core/identity.atto" ";"',
    'import module identity "from" "stdlib/core/identity.atto";',
    'import "stdlib/core/identi\\ty.atto";'
  ]) denied('E_LIBRARY_IMPORT',()=>inspectAtto(bad,'core'));
  assert.deepEqual(inspectAtto('import module identity from "stdlib/core/identity.atto";','core'),[id]);
});

test('inventory rejects hidden, symbol and accessor source entries without invoking getters',()=>{
  for(const mutate of [
    s=>Object.defineProperty(s.files,al,{value:'ignored'}),
    s=>Object.defineProperty(s.files,Symbol('hidden'),{value:'ignored'}),
    s=>Object.defineProperty(s.files,id,{enumerable:true,get(){throw Error('getter invoked');}})
  ]) {const m=manifest(),s=sources();mutate(s);denied('E_LIBRARY_INVENTORY',()=>check(m,s));}
  const m=manifest(),s=sources();
  Object.defineProperty(m.sources,'0',{enumerable:true,get(){throw Error('getter invoked');}});
  denied('E_LIBRARY_MANIFEST',()=>check(m,s));
});


test('line comments end at supported CR/LF and Unicode line boundaries',()=>{
  for(const sep of ['\r','\n','\r\n','\u0085','\u2028','\u2029']){
    assert.deepEqual(inspectAtto('// stdio.out is inert'+sep+
      'pub fnc f() -> int { return 1; }','core'),[]);
    denied('E_LIBRARY_HOST',()=>inspectAtto('// note'+sep+'stdio.out << 1;','core'));
    denied('E_LIBRARY_RUNTIME',()=>inspectAtto('// note'+sep+'await job;','alloc'));
    assert.deepEqual(inspectAtto('// note'+sep+
      'import "stdlib/core/identity.atto";','core'),[id]);
  }
  assert.deepEqual(inspectAtto('// final comment without newline: stdio.out','core'),[]);
});

test('manifest arrays reject hidden indices and custom iterators before invoking them',()=>{
  for(const mutate of [
    m=>Object.defineProperty(m.sources,'0',{enumerable:false}),
    m=>Object.setPrototypeOf(m.sources,{[Symbol.iterator](){throw Error('iterator invoked');}}),
    m=>Object.defineProperty(m.sources[0].capabilities,'0',{enumerable:false}),
    m=>Object.setPrototypeOf(m.sources[0].imports,{[Symbol.iterator](){throw Error('iterator invoked');}}),
    m=>Object.defineProperty(m.sources[0].capabilities,'0',{get(){throw Error('getter invoked');}}),
    m=>m.sources[0].capabilities.push('pure'),
    m=>m.sources.extra=1
  ]) {const m=manifest();mutate(m);denied('E_LIBRARY_MANIFEST',()=>check(m,sources()));}
});
test('returned profile metadata is immutable across admissions',()=>{
  const first=check(manifest(),sources());
  assert.throws(()=>first.profiles.core.push('std'),TypeError);
  assert.deepEqual(check(manifest(),sources()).profiles.core,['core']);
});

test('legacy published std paths are exact hosted aliases, never core or alloc',()=>{
  for(const path of ["stdlib/test.atto"]){
    const m=manifest(),s=sources();
    add(m,s,path,'std',[],'pub fnc fixture() -> int { return 1; }');
    assert.equal(check(m,s).libraryCount,2);
    for(const layer of ['core','alloc']){
      m.sources[1].layer=layer;
      denied('E_LIBRARY_MANIFEST',()=>check(m,s));
    }
    m.sources[1].layer='std';
    m.sources[0].imports=[path];
    s.files[id]='import "'+path+'";';
    denied('E_LIBRARY_LAYER',()=>check(m,s));
    m.sources[0].imports=[];s.files[id]='';
    add(m,s,al,'alloc',[path],'import "'+path+'";',['allocator']);
    denied('E_LIBRARY_LAYER',()=>check(m,s));
  }
});
test('legacy path exceptions do not classify unknown directories or filenames',()=>{
  for(const path of ['stdlib/net/unknown.atto','stdlib/net/sub/http_policy.atto',
      // moved to stdlib/std/net/; the old paths are no longer canonical
      'stdlib/net/http3_frames.atto','stdlib/net/http_policy.atto','stdlib/net/quic_varint.atto',
      'stdlib/other/test.atto','stdlib/test2.atto','stdlib/net//http_policy.atto',
      'stdlib/NET/http_policy.atto','stdlib/net/../test.atto']){
    const m=manifest(),s=sources();
    add(m,s,path,'std',[],'');
    denied('E_LIBRARY_INVENTORY',()=>check(m,s));
  }
});

test('hosted scheduler support cannot admit actor operations into std',()=>{
  for (const source of ['spawn Worker()', 'mailbox.next()']) {
    denied('E_LIBRARY_RUNTIME',()=>inspectAtto(source,'std'));
    assert.deepEqual(inspectAtto(source,'actor'),[]);
  }
});

function auditBindings(source, file) {
  const tokens = lexAtto(source);
  const globals = /^(?:u?int(?:8|16|32|64)?|[iu](?:8|16|32|64)|bool|boolean|string|char|float|double)$/;
  const names = new Set();
  const word = (i, name) => tokens[i]?.kind === 'word' && tokens[i].value === name;
  for (let i = 0; i < tokens.length; i++) {
    if (!word(i, 'import') || !word(i + 1, 'module')) continue;
    const unit = tokens[i + 2].value;
    const binding = word(i + 3, 'as') ? tokens[i + 4].value : unit;
    assert.ok(!globals.test(unit) && !globals.test(binding), file+' imports a primitive '+binding);
    assert.ok(!names.has(binding), file+' duplicates '+binding);
    names.add(binding);
    const used = tokens.some((token, j) => j > i && word(j, binding)
      && tokens[j - 1]?.value !== '.' && tokens[j + 1]?.kind === 'punct'
      && tokens[j + 1].value === '.' && tokens[j + 2]?.kind === 'word');
    assert.ok(used, file+' has no qualified use of '+binding);
  }
}

test('core, alloc and std imports have distinct, used module bindings', () => {
  const {files} = readLibraryTree(new URL('..', import.meta.url).pathname);
  for (const [file, source] of Object.entries(files)) {
    if (/^stdlib\/(core|alloc|std)\//.test(file)) auditBindings(source, file);
  }
});

test('comments, strings, shadowed primitives and duplicate imports do not satisfy the audit', () => {
  const imp = 'import module io from "atto.core/io"; ';
  assert.throws(() => auditBindings(imp+'// io.read()\n"io.read()";', 'sample'), /no qualified use/);
  assert.throws(() => auditBindings(imp+imp+'io.read();', 'sample'), /duplicates/);
  for (const name of ['string', 'int', 'int32', 'uint64']) {
    assert.throws(() => auditBindings('import module '+name+' from "atto.core/'+name+'";', 'sample'),
      /imports a primitive/);
  }
  auditBindings('import module io as core_io from "atto.core/io"; core_io.read();', 'sample');
});
