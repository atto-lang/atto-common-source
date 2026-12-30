import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {generate, contains, render} from '../scripts/generate-unicode17-xid.mjs';
const raw=readFileSync(new URL('../contracts/unicode/xid-ranges-17.0.0.json',import.meta.url),'utf8');
const data=JSON.parse(raw);
test('canonical range artifact and pinned source metadata',()=>{
  assert.equal(render(data),raw);
  assert.equal(data.schema,'atto.unicode.xid-ranges/v1');
  assert.equal(data.source.version,'17.0.0');
  assert.equal(data.source.sha256,'24c7fed1195c482faaefd5c1e7eb821c5ee1fb6de07ecdbaa64b56a99da22c08');
  assert.deepEqual(data.counts,{XID_Start:145893,XID_Continue:149221});
  for(const [name,ranges] of Object.entries(data.properties)){
    let previous=-2,count=0;
    for(const [a,b] of ranges){
      assert.ok(Number.isInteger(a)&&Number.isInteger(b)&&0<=a&&a<=b&&b<=0x10ffff);
      assert.ok(a>previous+1);
      assert.ok(b<0xd800||a>0xdfff);
      previous=b;count+=b-a+1;
    }
    assert.equal(count,data.counts[name]);
  }
  assert.equal(data.properties.XID_Start.length,691);
  assert.equal(data.properties.XID_Continue.length,806);
});
test('all code points against independently expanded artifact, plus subset',()=>{
  const start=data.properties.XID_Start,cont=data.properties.XID_Continue;
  const denseStart=new Uint8Array(0x110000),denseCont=new Uint8Array(0x110000);
  for(const [a,b] of start)denseStart.fill(1,a,b+1);
  for(const [a,b] of cont)denseCont.fill(1,a,b+1);
  for(let cp=0;cp<denseStart.length;cp++){
    assert.equal(contains(start,cp),!!denseStart[cp]);
    assert.equal(contains(cont,cp),!!denseCont[cp]);
    assert.ok(!denseStart[cp]||denseCont[cp]);
  }
});
test('fixed multilingual examples and non-scalar inputs',()=>{
  const examples=[['α',true,true],['〇',true,true],['𠮷',true,true],['あ',true,true],['한',true,true],['م',true,true],['न',true,true],['я',true,true],['\u0301',false,true],['_',false,true],['2',false,true],['😀',false,false],['\u202e',false,false]];
  for(const [s,a,b] of examples){
    assert.equal(contains(data.properties.XID_Start,s.codePointAt(0)),a);
    assert.equal(contains(data.properties.XID_Continue,s.codePointAt(0)),b);
  }
  for(const cp of [-1,0xd800,0xdfff,0x110000,NaN,1.5,Infinity,'65',null]){
    assert.equal(contains(data.properties.XID_Start,cp),false);
    assert.equal(contains(data.properties.XID_Continue,cp),false);
  }
});
test('reject wrong Unicode version and incomplete input',()=>{
  assert.throws(()=>generate('# DerivedCoreProperties-16.0.0.txt\n'));
  assert.throws(()=>generate('# DerivedCoreProperties-17.0.0.txt\n'));
});
test('optional full UCD regeneration and independent membership oracle',{skip:!process.env.ATTO_UCD17_DERIVED_CORE},()=>{
  const bytes=readFileSync(process.env.ATTO_UCD17_DERIVED_CORE);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),data.source.sha256);
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  assert.equal(render(generate(text)),raw);
  for(const name of ['XID_Start','XID_Continue']){
    const dense=new Uint8Array(0x110000);
    const re=new RegExp('^([0-9A-F]+)(?:\\.\\.([0-9A-F]+))?\\s*;\\s*'+name+'\\s*#','gm');
    for(const m of text.matchAll(re))dense.fill(1,parseInt(m[1],16),parseInt(m[2]??m[1],16)+1);
    for(let cp=0;cp<dense.length;cp++)assert.equal(contains(data.properties[name],cp),!!dense[cp]);
  }
  const mutants=[
    text.replace('17.0.0.txt','16.0.0.txt'),
    text.replace(/0041\.\.005A\s+; XID_Start/,'0041..0059 ; XID_Start'),
    text.replace(/0041\.\.005A\s+; XID_Start/,'D800..D819 ; XID_Start'),
    text.replace(/0041\.\.005A\s+; XID_Start/,'005A..0041 ; XID_Start'),
    text.replace(/0041\.\.005A\s+; XID_Start/,'0041..005A ; XID_Start; Extra')
  ];
  for(const mutant of mutants){assert.notEqual(mutant,text);assert.throws(()=>generate(mutant));}
});
