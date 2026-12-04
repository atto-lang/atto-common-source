// Host semantic equivalence certificate for the actual generated bounded
// source. Not a native compiler receipt. The only inputs are repository
// sources and deterministic fixtures generated in an exclusive directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

function translate(source,names) {
  // The closed scalar source contains no imports, strings or host effects.
  // Fail on unsupported syntax instead of making a general Atto interpreter.
  const js=source.replace(/^\s*\/\/.*$/gm,'')
    .replace(/(?:pub )?fnc (\w+)\(([^)]*)\) -> (?:int|bool) \{/g,(_,n,args)=>
      'function '+n+'('+args.replace(/\b(?:int|bool) /g,'')+') {')
    .replace(/if (.*?) then return (.*?); fi/g,'if ($1) { return $2; }')
    .replace(/if (.*?) then/g,'if ($1) {').replace(/\bfi\b/g,'}');
  assert.doesNotMatch(js,/\b(?:pub|fnc|then|fi|new|import|eval|require|process|globalThis)\b/);
  return Function(js+';return {'+names.join(',')+'};')();
}
function load() {
  const dir=mkdtempSync(join(tmpdir(),'atto-zorde-packed-'));
  try {
    execFileSync(process.execPath,[fileURLToPath(new URL('./zorde-core-guest.mjs',import.meta.url))],{
      env:{...process.env,ATTO_GUEST_EMIT_DIR:'',ATTO_GUEST_COMPACT_EMIT_DIR:'',ATTO_GUEST_BOUNDED_EMIT_DIR:dir},
      timeout:30000,stdio:'pipe'
    });
    const source=readFileSync(join(dir,'case-00.atto'),'utf8');
    const end=source.indexOf('fnc case_test()');
    assert.ok(end>0);
    const packed=translate(source.slice(0,end),['utf8_step','scan_quotient','scan_state','scan_ascii','scan_encode','scan_step','scan_four','zorde_ascii_octet','zorde_string_finish']);
    const unicode=readFileSync(new URL('../stdlib/core/unicode.atto',import.meta.url),'utf8');
    const zorde=readFileSync(new URL('../stdlib/core/zorde.atto',import.meta.url),'utf8');
    const original=translate(unicode+'\n'+zorde,['utf8_step','zorde_ascii_octet','zorde_string_finish']);
    return {packed,original};
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
const {packed:p,original:o}=load();
function unpack(value){return [p.scan_quotient(value),p.scan_state(value),p.scan_ascii(value)];}
function referenceStep([count,state,ascii],policy,byte) {
  const next=o.utf8_step(state,byte);
  return [count+Number(next===0),next,ascii&&o.zorde_ascii_octet(policy,byte)];
}
test('every finite one-byte packed transition agrees with original source',()=>{
  let checked=0;
  for(let count=0;count<=32;count++)
    for(let state=-1;state<=7;state++)
      for(const ascii of [false,true])
        for(let policy=0;policy<=3;policy++)
          for(let byte=0;byte<256;byte++){
            const before=[count,state,ascii];
            const value=p.scan_encode(...before);
            const expected=referenceStep(before,policy,byte);
            assert.deepEqual(unpack(p.scan_step(value,policy,byte)),expected);
            checked++;
          }
  assert.equal(checked,608256);
  console.log('PACKED_ONE_STEP_EQUIVALENCE checked='+checked);
});
test('quotient domain, full encoding range and boundary conditions',()=>{
  for(let x=0;x<800;x++)assert.equal(p.scan_quotient(x),Math.floor(x/20));
  let checked=0;
  for(let count=0;count<=33;count++)
    for(let state=-1;state<=7;state++)
      for(const ascii of [false,true]){
        assert.deepEqual(unpack(p.scan_encode(count,state,ascii)),[count,state,ascii]);
        checked++;
      }
  assert.equal(checked,612);
  assert.notEqual(p.scan_quotient(800),40,'outside proved domain');
  assert.equal(p.scan_state(p.scan_step(p.scan_encode(0,-1,true),0,65)),-1);
  console.log('PACKED_BOUNDARY_EQUIVALENCE quotient=800 states='+checked);
});
test('four-byte grouping and final status agree for deterministic streams',()=>{
  let seed=0x421903,checked=0;
  const next=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const corpus=[[],[65],[192,175],[237,160,128],[244,144,128,128],[240,159],[239,187,191],[240,159,152,128],Array(33).fill(65)];
  for(let i=0;i<4096;i++){
    const length=next()%34;
    corpus.push(Array.from({length},()=>next()>>>24));
  }
  for(const bytes of corpus)for(let policy=0;policy<=3;policy++){
    let expected=[0,0,true];
    for(const byte of bytes)expected=referenceStep(expected,policy,byte);
    for(let offset=0;offset<=Math.min(3,bytes.length);offset++){
      let actual=1,j=0;
      for(;j<offset;j++)actual=p.scan_step(actual,policy,bytes[j]);
      for(;j+4<=bytes.length;j+=4)actual=p.scan_four(actual,policy,...bytes.slice(j,j+4));
      for(;j<bytes.length;j++)actual=p.scan_step(actual,policy,bytes[j]);
      const metrics=unpack(actual);
      assert.deepEqual(metrics,expected);
      for(const [min,max] of [[0,33],[1,3],[3,3],[32,33]])
        assert.equal(p.zorde_string_finish(min,max,...metrics),o.zorde_string_finish(min,max,...expected));
      checked++;
    }
  }
  console.log('PACKED_GROUPED_EQUIVALENCE schedules='+checked);
  assert.ok(checked>16000);
});

test('all emitted bounded guest bodies execute with expected result',()=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-zorde-body-'));
  try {
    execFileSync(process.execPath,[fileURLToPath(new URL('./zorde-core-guest.mjs',import.meta.url))],{
      env:{...process.env,ATTO_GUEST_EMIT_DIR:'',ATTO_GUEST_COMPACT_EMIT_DIR:'',ATTO_GUEST_BOUNDED_EMIT_DIR:dir},
      timeout:30000,stdio:'pipe'
    });
    const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
    assert.equal(manifest.evidence.length,48);
    let checkpoints=0;
    for(const row of manifest.evidence){
      const source=readFileSync(join(dir,row.name+'.atto'),'utf8');
      if(source.includes('const packed_prefix =')) {
        checkpoints++;
        assert.equal(row.name,'case-14');
        assert.equal((source.match(/const packed_prefix =/g)||[]).length,1);
      }
      assert.equal(translate(source,['main']).main(),row.expected,row.name);
    }
    assert.equal(checkpoints,1);
    console.log('PACKED_GENERATED_BODY_PASS guests=48 checkpoints='+checkpoints);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
