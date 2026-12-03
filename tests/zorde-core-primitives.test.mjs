import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// Narrow mechanical translation of these checked-in scalar functions only.
// This is a host semantic check, not a parser or native guest execution.
function load(file, names) {
  const source=readFileSync(new URL('../stdlib/core/'+file,import.meta.url),'utf8');
  const js=source.replace(/^\/\/.*$/gm,'')
    .replace(/pub fnc (\w+)\(([^)]*)\) -> (?:int|bool) \{/g,(_,n,args)=>
      'function '+n+'('+args.replace(/\b(?:int|bool) /g,'')+') {')
    .replace(/if (.*?) then return (.*?); fi/g,'if ($1) { return $2; }')
    .replace(/if (.*?) then/g,'if ($1) {').replace(/\bfi\b/g,'}');
  assert.doesNotMatch(js,/\b(?:pub|fnc|then|fi|new|import)\b/);
  return Function(js+';return {'+names.join(',')+'};')();
}
const {utf8_step:step}=load('unicode.atto',['utf8_step']);
const {zorde_string_preflight:pre,zorde_ascii_octet:ascii,zorde_string_finish:finish}=
  load('zorde.atto',['zorde_string_preflight','zorde_ascii_octet','zorde_string_finish']);
function scan(bytes) {
  let state=0,count=0;
  for(const b of bytes){state=step(state,b);if(state===-1)return -1;if(state===0)count++;}
  return state===0?count:-1;
}
function reference(bytes) {
  try {return Array.from(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Uint8Array.from(bytes))).length;}
  catch{return -1;}
}
function validate(bytes,min,max,policy,budget=65536) {
  const p=pre(min,max,policy,bytes.length,budget);if(p!==0)return p;
  let state=0,count=0,ok=true;
  for(const b of bytes){state=step(state,b);if(state===-1)break;if(state===0)count++;ok=ascii(policy,b)&&ok;}
  return finish(min,max,count,state,ok);
}
test('all singleton and two-octet inputs, deterministic longer corpus',()=>{
  assert.equal(scan([]),0);let cases=1,seed=0x41f920;
  const check=b=>{assert.equal(scan(b),reference(b));cases++;};
  for(let a=0;a<256;a++){check([a]);for(let b=0;b<256;b++)check([a,b]);}
  for(let i=0;i<50000;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const len=3+seed%6, b=[];
    for(let j=0;j<len;j++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;b.push(seed>>>24);}check(b);}
  assert.equal(cases,115793);
});
test('every Unicode scalar encodes as exactly one, including BOM and supplementary planes',()=>{
  const encoder=new TextEncoder();let checked=0;
  for(let cp=0;cp<=0x10ffff;cp++){if(cp>=0xd800&&cp<=0xdfff)continue;
    assert.equal(scan(encoder.encode(String.fromCodePoint(cp))),1);checked++;}
  assert.equal(checked,1112064);
});
test('malformed, incomplete, sticky and out-of-range transition cases',()=>{
  for(const b of [[192,175],[237,160,128],[244,144,128,128],[240,159],[128],[255],[-1],[256]])
    assert.equal(scan(b),-1);
  for(let b=0;b<256;b++)assert.equal(step(-1,b),-1);
  for(const s of [-2,8,Number.MAX_SAFE_INTEGER])assert.equal(step(s,65),-1);
});
test('ASCII policy, length and resource status precedence',()=>{
  const e=s=>new TextEncoder().encode(s);
  for(let b=0;b<256;b++){
    assert.equal(ascii(1,b),/^[A-Za-z]$/.test(String.fromCharCode(b)));
    assert.equal(ascii(2,b),/^[A-Z]$/.test(String.fromCharCode(b)));
    assert.equal(ascii(3,b),/^[a-z]$/.test(String.fromCharCode(b)));
  }
  for(const [s,min,max,p,result] of [['',2,3,0,5],['a',2,3,0,5],['hey',2,3,0,0],
    ['four',2,3,0,6],['é😀',2,3,0,0],['é😀',2,20,1,7],['Az',2,20,1,0],
    ['A1',2,20,1,7],['e\u0301',2,3,0,0],['\ufeffa',2,3,0,0]])
    assert.equal(validate(e(s),min,max,p),result);
  assert.equal(validate([255],2,3,1),4);
  assert.equal(validate([49],2,3,1),5);
  assert.equal(validate(e('AAAA'),2,3,1),6);
  assert.equal(validate(new Uint8Array(65536).fill(65),0,65537,1),0);
  assert.equal(validate(new Uint8Array(65537).fill(65),0,65537,1),3);
  assert.equal(pre(4,3,4,65537,65536),1);
  assert.equal(pre(0,4,4,65537,65536),2);
  assert.equal(pre(0,4,5,0,65536),2);
  assert.equal(pre(0,4,6,0,65536),2);
  assert.equal(pre(0,4,7,0,65536),1);
  assert.equal(pre(0,4,0,-1,65536),3);
  assert.equal(pre(0,4,0,0,-1),3);
});

// AttoSpec #465 pinned corpus: a860b83955154ee1e9b55b17e762485e55a5efb1
// Fixture blob 4c4d1d22f24ed28b7206ca25731e1fef07d8c8da. Same-org target vectors; host-only.
const specCorpus = {
  "rules": {
    "Z": {
      "min": 2,
      "max": 3,
      "chars": "any"
    },
    "Username": {
      "min": 3,
      "max": 32,
      "chars": "any"
    },
    "ASCIIName": {
      "min": 2,
      "max": 20,
      "chars": "ascii_letters"
    }
  },
  "cases": [
    [
      "Z",
      "",
      false
    ],
    [
      "Z",
      "a",
      false
    ],
    [
      "Z",
      "ab",
      true
    ],
    [
      "Z",
      "hey",
      true
    ],
    [
      "Z",
      "four",
      false
    ],
    [
      "Z",
      "é😀",
      true
    ],
    [
      "Z",
      "😀😀😀",
      true
    ],
    [
      "Z",
      "🇵🇪",
      true
    ],
    [
      "Z",
      "é",
      true
    ],
    [
      "Z",
      "é",
      false
    ],
    [
      "Z",
      "﻿a",
      true
    ],
    [
      "Username",
      "ab",
      false
    ],
    [
      "Username",
      "abc",
      true
    ],
    [
      "Username",
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      true
    ],
    [
      "Username",
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      false
    ],
    [
      "ASCIIName",
      "Az",
      true
    ],
    [
      "ASCIIName",
      "A_",
      false
    ],
    [
      "ASCIIName",
      "A1",
      false
    ],
    [
      "ASCIIName",
      "Aé",
      false
    ],
    [
      "ASCIIName",
      "Ａb",
      false
    ],
    [
      "ASCIIName",
      "aaaaaaaaaaaaaaaaaaaa",
      true
    ],
    [
      "ASCIIName",
      "aaaaaaaaaaaaaaaaaaaaa",
      false
    ]
  ],
  "malformedUtf8": [
    [
      192,
      175
    ],
    [
      237,
      160,
      128
    ],
    [
      244,
      144,
      128,
      128
    ],
    [
      240,
      159
    ],
    [
      128
    ],
    [
      255
    ]
  ]
};
test('AttoSpec string-refinement corpus: all literals and malformed inputs for each rule',()=>{
  const enc=new TextEncoder();
  const policy=r=>r.chars==='any'?0:r.chars==='ascii_letters'?1:assert.fail('unrecognized policy');
  assert.equal(specCorpus.cases.length,22);
  assert.equal(specCorpus.malformedUtf8.length,6);
  for(const [name,value,expected] of specCorpus.cases){
    const rule=specCorpus.rules[name];
    assert.equal(validate(enc.encode(value),rule.min,rule.max,policy(rule))===0,expected,JSON.stringify([name,value]));
  }
  for(const bytes of specCorpus.malformedUtf8) for(const rule of Object.values(specCorpus.rules))
    assert.equal(validate(bytes,rule.min,rule.max,policy(rule)),4);
});
