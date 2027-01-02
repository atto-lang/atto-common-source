// Structural source admission only. Not a compiler, linker, or freestanding proof.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// What each layer may import. Not a linear order: `std` (hosted) and `actor`
// (actor platform) both build on core/alloc, and neither may import the other.
// An actor-free compiler (atto-source.mini) therefore drops stdlib/actor whole.
const PROFILES = Object.freeze({
  core: Object.freeze(['core']),
  alloc: Object.freeze(['core','alloc']),
  std: Object.freeze(['core','alloc','std']),
  actor: Object.freeze(['core','alloc','actor'])
});
const SCHEDULER=Object.freeze(['spawn','await','select','suspend','actor','supervisor','mailbox','Channel','ActorGroup']);
const caps={
  core:['pure','target.atomic','target.mmio'],
  alloc:['pure','allocator','target.atomic','target.mmio'],
  std:['pure','allocator','os.fs','os.net','os.process','os.clock','os.stdio','host.scheduler','host.ffi'],
  actor:['pure','allocator','actor.runtime']
};
const SCHEMA='atto.library.layers.v1';
const FAIL = (code, detail) => { throw new TypeError(code + ': ' + detail); };
const exact=(o,keys,where)=>{
  if (!o || typeof o!=='object' || Array.isArray(o) || Object.getPrototypeOf(o)!==Object.prototype)
    FAIL('E_LIBRARY_MANIFEST',where+' must be plain object');
  const ownKeys=Reflect.ownKeys(o);
  if(ownKeys.length!==keys.length || ownKeys.some(k=>{
    const d=Object.getOwnPropertyDescriptor(o,k);
    return typeof k!=='string' || !keys.includes(k) ||
      !d?.enumerable || !Object.hasOwn(d,'value');
  }))
    FAIL('E_LIBRARY_MANIFEST',where+' has missing/extra/accessor fields');
};
// Preserve the one published legacy module path without making arbitrary stdlib
// directories canonical. This exact path belongs to hosted std, not core.
const LEGACY_STD = Object.freeze(["stdlib/test.atto"]);
const layerOf=p=>{
  if(typeof p!=='string')return null;
  if(LEGACY_STD.includes(p))return 'std';
  if(/^stdlib\/(core|alloc|std|actor)\/[A-Za-z0-9_/-]+\.atto$/.test(p)
     && !p.split('/').includes('..') && !p.includes('//'))return p.split('/')[1];
  return null;
};
const canonical=p=>layerOf(p)!==null;
const uniqueArray=(v,where)=>{
  const reject=()=>FAIL('E_LIBRARY_MANIFEST',where+' is not dense, ordinary and unique');
  if (!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype ||
      Reflect.ownKeys(v).length!==v.length+1) reject();
  const seen=new Set();
  for(let i=0;i<v.length;i++){
    const d=Object.getOwnPropertyDescriptor(v,String(i));
    if(!d?.enumerable || !Object.hasOwn(d,'value') || seen.has(d.value)) reject();
    seen.add(d.value);
  }
};
// Simple lexical scanner, protecting comments/strings from host-name false positives.
// Unknown/unclosed source forms are rejected rather than guessed safe.
export function lexAtto(source){
  if(typeof source!=='string') FAIL('E_LIBRARY_SOURCE','source must be UTF-8 string');
  if(source.includes(String.fromCharCode(0)) || source.includes(String.fromCharCode(0xfeff)))
    FAIL('E_LIBRARY_SOURCE','NUL/BOM is not legal canonical Atto source');
  const out=[];let i=0;
  while(i<source.length){
    const ch=source[i],nx=source[i+1];
    if(/[\s\u0085]/.test(ch)){i++;continue;}
    if(ch==='/' && nx==='/'){
      // Match the line separators admitted by the JS worker lexer. Other
      // backends may reject some Unicode controls outright; this is only
      // a conservative structural guard, not source-language admission.
      i+=2;
      while(i<source.length && !/[\r\n\u0085\u2028\u2029]/.test(source[i]))i++;
      continue;
    }
    if(ch==='/' && nx==='*'){
      i+=2;let depth=1;
      while(i<source.length && depth){
        if(source.startsWith('/*',i)){
          if(++depth>64) FAIL('E_LIBRARY_SOURCE','comment nesting exceeded');
          i+=2;
        }else if(source.startsWith('*/',i)){depth--;i+=2;}
        else i++;
      }
      if(depth) FAIL('E_LIBRARY_SOURCE','unclosed block comment');
      continue;
    }
    if(ch==='"'||ch==="'"){
      const quote=ch;let value='',closed=false,escaped=false;i++;
      while(i<source.length){
        if(source[i]==='\\'){escaped=true;if(i+1>=source.length)break;value+=source[i+1];i+=2;continue;}
        if(source[i]===quote){i++;closed=true;break;}
        value+=source[i++];
      }
      if(!closed) FAIL('E_LIBRARY_SOURCE','unclosed string literal');
      out.push({kind:'string',value,escaped});continue;
    }
    if(/[A-Za-z_]/.test(ch)){
      const start=i++;while(i<source.length&&/[A-Za-z0-9_]/.test(source[i]))i++;
      out.push({kind:'word',value:source.slice(start,i)});continue;
    }
    if(/[0-9]/.test(ch)){
      const start=i++;while(i<source.length&&/[A-Za-z0-9_]/.test(source[i]))i++;
      out.push({kind:'number',value:source.slice(start,i)});continue;
    }
    out.push({kind:'punct',value:ch});i++;
  }
  return out;
}
const at=(t,i)=>t[i]?.value;
// core may borrow an array, so `Array<T> name` is admitted as a parameter of a
// named function, also with `mut`. Every other use could create, keep or return one
// (atto-spec 2026-12-31-core-borrowed-arrays).
function isBorrowedArrayParameter(t,i){
  let end=i+1,depth=0;
  if(at(t,end)!=='<')return false;
  do{
    const v=at(t,end++);
    if(v==='<')depth++;
    else if(v==='>')depth--;
    else if(v===undefined||!(t[end-1].kind==='word'||v===','))return false;
  }while(depth);
  if(t[end]?.kind!=='word'||![',',')'].includes(at(t,end+1)))return false;
  let open=i-1;
  if(at(t,open)==='mut')open--;
  if(!['(',','].includes(at(t,open)))return false;
  for(let nested=0;;open--){
    const v=at(t,open);
    if(v===undefined||[';','{','}'].includes(v))return false;
    if(v===')')nested++;
    else if(v==='('&&nested--===0)break;
  }
  return t[open-1]?.kind==='word'&&at(t,open-2)==='fnc';
}
// The source after `from`: a string, or a library name with dots as in `core.io`.
function importSource(t,i){
  if(t[i]?.kind==='string')return {value:t[i].value,end:i};
  let value='',end=i;
  for(;t[end]?.kind==='word';end+=2){
    value+=at(t,end);
    if(at(t,end+1)!=='.')return {value,end};
    value+='.';
  }
  return FAIL('E_LIBRARY_IMPORT','unrecognized import source');
}
export function inspectAtto(source,layer){
  if(!Object.hasOwn(PROFILES,layer))FAIL('E_LIBRARY_MANIFEST','unknown layer');
  const t=lexAtto(source), imports=[];
  for(let i=0;i<t.length;i++){
    const w=at(t,i),next=at(t,i+1),isWord=t[i].kind==='word';
    if(w==='import'&&isWord){
      let p,from;
      if(['module','namespace'].includes(next) && t[i+1]?.kind==='word' && t[i+2]?.kind==='word' &&
          at(t,i+3)==='from' && t[i+3]?.kind==='word'){
        from=importSource(t,i+4);
      }else if(['module','namespace'].includes(next) && t[i+1]?.kind==='word' && t[i+2]?.kind==='word' &&
          at(t,i+3)==='as' && t[i+3]?.kind==='word' && t[i+4]?.kind==='word' &&
          at(t,i+5)==='from' && t[i+5]?.kind==='word'){
        // An alias is only for a unit that declares a module of the same name,
        // such as std/policy/io importing core/io. A file without a module may have
        // the name of the namespace, as alloc/reactive does, and that is not seen here.
        const name=at(t,i+2);
        if(next==='module' && !t.some((x,j)=>x.kind==='word'&&x.value==='module'&&at(t,j-1)==='define'&&at(t,j+1)===name))
          FAIL('E_LIBRARY_IMPORT','import alias without a name clash: '+name);
        from=importSource(t,i+6);
      }else if(t[i+1]?.kind==='string'){p=t[i+1].value;i++;}
      else FAIL('E_LIBRARY_IMPORT','unrecognized import syntax');
      if(from){p=from.value;i=from.end;}
      if(t[i].escaped)FAIL('E_LIBRARY_IMPORT','escaped library import: '+p);
      // `core.io`, and the older spelling `atto.core/io`.
      const builtin=/^(core|alloc|std|actor)\.([a-z][a-z0-9_]{0,63})$/.exec(p)
        ??/^atto\.(core|alloc|std|actor)\/([a-z][a-z0-9_]{0,63})$/.exec(p);
      if(builtin) p=`stdlib/${builtin[1]}/${builtin[2]}.atto`;
      if(!canonical(p))FAIL('E_LIBRARY_IMPORT','import must use a canonical library selector or stdlib path: '+p);
      if(at(t,i+1)!==';' || t[i+1]?.kind!=='punct')FAIL('E_LIBRARY_IMPORT','import must end with semicolon');
      imports.push(p);i++;continue;
    }
    if(isWord && ['extern','foreign','syscall','dlopen','ffi'].includes(w))
      FAIL('E_LIBRARY_HOST','foreign/host entrypoint in portable source');
    if(layer!=='std' && isWord){
      if(w==='using'&&next==='io')FAIL('E_LIBRARY_HOST','host I/O effect in freestanding layer');
      if(['stdio','stdin','stdout','stderr','env','fs','process','filesystem','socket','thread','net','os','std','wasi','libc','java','dotnet'].includes(w)
         && (next==='.' || (next===':' && at(t,i+2)===':')))FAIL('E_LIBRARY_HOST','host namespace '+w);
      if(w==='std'&&next==='.' )FAIL('E_LIBRARY_HOST','std reference');
      if(w==='System'&&next==='.')FAIL('E_LIBRARY_HOST','host system reference');
    }
    // Portable core/alloc may not depend on the actor scheduler or suspend.
    // Hosted std can use async adapters, but the actor platform is separate:
    // only stdlib/actor may name it.
    if(isWord &&
       ((['core','alloc'].includes(layer) && SCHEDULER.includes(w)) ||
        (layer==='std' && ['spawn','actor','supervisor','mailbox','ActorGroup'].includes(w))))
      FAIL('E_LIBRARY_RUNTIME','actor/scheduler construct in '+layer+': '+w);
    if(layer==='core' && isWord){
      if(w==='new')FAIL('E_LIBRARY_ALLOCATION','new in core');
      if(w==='alloc'&&next==='.')FAIL('E_LIBRARY_ALLOCATION','alloc namespace in core');
      if(['Array','List','Map','Set','Box','Arc','String'].includes(w) && !(w==='Array' && isBorrowedArrayParameter(t,i)))
        FAIL('E_LIBRARY_ALLOCATION','potential heap-backed '+w+' in core');
    }
  }
  if(new Set(imports).size!==imports.length)FAIL('E_LIBRARY_IMPORT','duplicate import');
  return imports;
}
// The caller must enumerate all stdlib/*.atto files. Missing sources are rejection, not a pass.
export function validateLibraryLayers(manifest,sources){
  exact(manifest,['schema','status','sources','proof'], 'manifest');
  if(manifest.schema!==SCHEMA||manifest.status!=='CANDIDATE_NOT_EXECUTED')
    FAIL('E_LIBRARY_MANIFEST','schema/status mismatch');
  exact(manifest.proof,['compiledGuestCases','freestandingImageLinked','backendParityVerified'],'proof');
  if(manifest.proof.compiledGuestCases!==0||manifest.proof.freestandingImageLinked!==false
     ||manifest.proof.backendParityVerified!==false)
    FAIL('E_LIBRARY_EVIDENCE','structural-only manifest cannot claim guest proof');
  uniqueArray(manifest.sources,'source inventory');
  if(manifest.sources.length===0)
    FAIL('E_LIBRARY_MANIFEST','empty inventory');
  exact(sources,['files'],'source set');
  exactSourceFiles(sources.files);
  const byPath=new Map;
  for(const e of manifest.sources){
    exact(e,['path','layer','imports','capabilities','execution'],'source');
    if(!canonical(e.path)||layerOf(e.path)!==e.layer)
      FAIL('E_LIBRARY_MANIFEST','invalid source path/layer');
    if(byPath.has(e.path))FAIL('E_LIBRARY_MANIFEST','duplicate source path');
    if(e.execution!=='NOT_EXECUTED')FAIL('E_LIBRARY_EVIDENCE','backend execution unverified');
    uniqueArray(e.imports,e.path+' imports');
    uniqueArray(e.capabilities,e.path+' capabilities');
    if(e.imports.some(p=>!canonical(p)))
      FAIL('E_LIBRARY_MANIFEST','noncanonical imports');
    if(e.capabilities.some(c=>!caps[e.layer].includes(c)))
      FAIL('E_LIBRARY_CAPABILITY','forbidden capability for '+e.path);
    byPath.set(e.path,e);
  }
  const actual=Object.keys(sources.files).sort(), declared=[...byPath.keys()].sort();
  if(JSON.stringify(actual)!==JSON.stringify(declared))
    FAIL('E_LIBRARY_INVENTORY','all checked-in .atto files must be registered');
  for(const [p,e] of byPath){
    const imports=inspectAtto(sources.files[p],e.layer);
    // new-class construction is an allocator effect even inside hosted std;
    // a module with this effect cannot declare itself as pure-only.
    const tokens=lexAtto(sources.files[p]);
    if(tokens.some(token=>token.kind==='word'&&token.value==='new')
       && !e.capabilities.includes('allocator'))
      FAIL('E_LIBRARY_CAPABILITY','allocation effect missing in '+p);
    if(e.layer==='actor' && tokens.some(token=>token.kind==='word'&&SCHEDULER.includes(token.value))
       && !e.capabilities.includes('actor.runtime'))
      FAIL('E_LIBRARY_CAPABILITY','actor runtime capability missing in '+p);
    if(tokens.some((token,i)=>token.kind==='word' && token.value==='stdio' && tokens[i+1]?.value==='.')
       && !e.capabilities.includes('os.stdio'))
      FAIL('E_LIBRARY_CAPABILITY','stdio capability missing in '+p);
    if(JSON.stringify(imports.slice().sort())!==JSON.stringify(e.imports.slice().sort()))
      FAIL('E_LIBRARY_IMPORT','declared/actual imports differ for '+p);
    for(const dep of imports){
      const target=byPath.get(dep);
      if(!target)FAIL('E_LIBRARY_IMPORT','unregistered dependency '+dep);
      if(!PROFILES[e.layer].includes(target.layer))
        FAIL('E_LIBRARY_LAYER',e.layer+' cannot depend on '+target.layer);
    }
  }
  // Edges to a layer that may not be imported are rejected above. Cycles within a layer are forbidden too,
  // including self-imports, to keep module initialization and linking acyclic.
  const state=new Map();
  const visit=(p,trail)=>{
    if(state.get(p)===1)
      FAIL('E_LIBRARY_CYCLE','import cycle: '+[...trail,p].join(' -> '));
    if(state.get(p)===2)return;
    state.set(p,1);
    for(const dep of byPath.get(p).imports) visit(dep,[...trail,p]);
    state.set(p,2);
  };
  for(const p of byPath.keys())visit(p,[]);
  return {structuralAdmission:true,freestandingGuestProved:false,backendParityCertified:false,
    libraryCount:byPath.size,profiles:PROFILES};
}
function exactSourceFiles(files){
  if(!files||typeof files!=='object'||Array.isArray(files)||Object.getPrototypeOf(files)!==Object.prototype)
    FAIL('E_LIBRARY_INVENTORY','source set must be a plain object');
  for(const p of Reflect.ownKeys(files)){
    const d=Object.getOwnPropertyDescriptor(files,p);
    if(!canonical(p)||!d?.enumerable||!Object.hasOwn(d,'value')||typeof d.value!=='string')
      FAIL('E_LIBRARY_INVENTORY','unknown, hidden or accessor source path/content');
  }
}
export function readLibraryTree(root){
  const files={};const stdlib=path.join(root,'stdlib');
  if(fs.existsSync(stdlib) && !fs.lstatSync(stdlib).isDirectory())
    FAIL('E_LIBRARY_INVENTORY','stdlib root must be a real directory, never a symlink');
  const visit=(dir)=>{
    if(!fs.existsSync(dir))return;
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      const p=path.join(dir,e.name);
      if(e.isSymbolicLink())FAIL('E_LIBRARY_INVENTORY','symlink in stdlib');
      if(e.isDirectory())visit(p);
      else if(e.isFile()&&p.endsWith('.atto')){
        const rel=path.relative(root,p).split(path.sep).join('/');
        if(!canonical(rel))FAIL('E_LIBRARY_INVENTORY','unclassified .atto path: '+rel);
        const b=fs.readFileSync(p);
        if(b.length>=3 && b[0]===0xef && b[1]===0xbb && b[2]===0xbf)
          FAIL('E_LIBRARY_SOURCE','UTF-8 BOM forbidden in '+rel);
        const src=new TextDecoder('utf-8',{fatal:true}).decode(b);
        files[rel]=src;
      }else if(!e.isFile())FAIL('E_LIBRARY_INVENTORY','non-regular library entry');
    }
  };visit(stdlib);
  return {files};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{
    const root=path.resolve(process.argv[2]||'.');
    const manifest=JSON.parse(fs.readFileSync(path.join(root,'contracts/library-layers-v1.json'),'utf8'));
    const result=validateLibraryLayers(manifest,readLibraryTree(root));
    console.log(JSON.stringify(result,null,2));
  }catch(e){console.error(String(e));process.exitCode=1;}
}

// Compiler-side planning only. The compiler supplies the trusted target
// profile and grants, never an import request from guest source. Resolve
// the complete graph before pruning, regardless of reachability at runtime.
export function planLibraryImports(manifest,sources,profile,roots,grants=[]) {
  if(typeof profile!=='string'||!Object.hasOwn(PROFILES,profile))
    FAIL('E_LIBRARY_LAYER','unknown profile');
  uniqueArray(roots,'roots');
  uniqueArray(grants,'target grants');
  const permitted=new Set(PROFILES[profile].flatMap(layer=>caps[layer]));
  const available=new Set(grants);
  for(const grant of available) {
    if(grant==='pure'||!permitted.has(grant))
      FAIL('E_LIBRARY_CAPABILITY','invalid target grant for '+profile);
  }
  validateLibraryLayers(manifest,sources);
  const index=new Map(manifest.sources.map(unit=>[unit.path,unit]));
  const ordered=[],seen=new Set(),required=new Set();
  function visit(path) {
    if(seen.has(path))return;
    const unit=index.get(path);
    if(!unit)FAIL('E_LIBRARY_IMPORT','unknown library unit');
    if(!PROFILES[profile].includes(unit.layer))
      FAIL('E_LIBRARY_LAYER',profile+' cannot import '+path);
    seen.add(path);
    for(const dep of unit.imports)visit(dep);
    if(unit.layer==='alloc')required.add('allocator');
    for(const cap of unit.capabilities)if(cap!=='pure')required.add(cap);
    ordered.push(path);
  }
  for(const root of roots)visit(root);
  for(const cap of required)if(!available.has(cap))
    FAIL('E_LIBRARY_CAPABILITY','missing '+cap+' for '+profile);
  return {profile,ordered,required:[...required].sort(),execution:'NOT_EXECUTED'};
}

// Call after atto-stdlib check-profile. The build owns both JSON inputs
// and the target grants. Never take a selection or lock from a guest.
export function planCompilerImports(manifest,sources,profile,roots,grants,backend,selection,lock) {
  if(typeof backend!=='string'||!backend||selection?.backend!==backend||
     selection.schema!=='atto.stdlib.profile-selection.v1'||selection.execution!=='NOT_EXECUTED'||
     lock?.version!==1||!Array.isArray(lock.units)||!lock.units.length)
    FAIL('E_LIBRARY_PROFILE','unknown profile or missing adoption lock');
  for(const key of ['commit','tree']){
    const pin=lock.upstream?.[key];
    if(typeof pin!=='string'||!/^[0-9a-f]{40}$/.test(pin)||selection.upstream?.[key]!==pin)
      FAIL('E_LIBRARY_PROFILE','selection and lock revisions differ');
  }
  uniqueArray(selection.sources,'eligible units');
  const eligible=new Set(selection.sources);
  const adopted=new Set();
  for(const unit of lock.units){
    if(!canonical(unit?.source)||!eligible.has(unit.source)||adopted.has(unit.source))
      FAIL('E_LIBRARY_PROFILE','ineligible or duplicate adoption');
    adopted.add(unit.source);
  }
  const plan=planLibraryImports(manifest,sources,profile,roots,grants);
  for(const path of plan.ordered)if(!adopted.has(path))
    FAIL('E_LIBRARY_PROFILE','unadopted dependency '+path);
  return {...plan,backend};
}
