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

/* Finite product certificate: reference trie built from all valid scalar
 * encodings, not from the authored transition conditions. Completing a
 * scalar returns to root; invalid input enters an absorbing sink. */
function scalarTrie() {
  const rows=[new Int32Array(256).fill(-1)], encoder=new TextEncoder();
  for(let cp=0;cp<=0x10ffff;cp++){
    if(cp>=0xd800&&cp<=0xdfff)continue;
    const bytes=encoder.encode(String.fromCodePoint(cp));
    let node=0;
    for(let i=0;i<bytes.length;i++){
      let next=rows[node][bytes[i]];
      if(i===bytes.length-1){
        assert.ok(next===-1||next===0,'prefix-free encoding');
        rows[node][bytes[i]]=0;
      }else{
        if(next===-1){
          next=rows.length;
          rows.push(new Int32Array(256).fill(-1));
          rows[node][bytes[i]]=next;
        }
        assert.ok(next>0,'nonterminal prefix');
        node=next;
      }
    }
  }
  return rows;
}
function certifyTrie(rows, transition) {
  const relation=new Int32Array(rows.length).fill(-2);
  relation[0]=0;
  let checked=0;
  for(let node=0;node<rows.length;node++){
    assert.notEqual(relation[node],-2,'unreachable reference node');
    for(let octet=0;octet<256;octet++){
      const expected=rows[node][octet], actual=transition(relation[node],octet);
      checked++;
      if(expected===-1)assert.equal(actual,-1,'invalid edge');
      else if(expected===0)assert.equal(actual,0,'scalar completion');
      else {
        assert.ok(actual>0&&actual<=7,'partial edge');
        if(relation[expected]!==-2)assert.equal(relation[expected],actual,'functional relation');
        relation[expected]=actual;
      }
    }
  }
  for(let octet=0;octet<256;octet++){
    checked++;
    assert.equal(transition(-1,octet),-1,'absorbing rejection');
  }
  return {states:rows.length,checked,implementationStates:[...new Set(relation)].sort()};
}
test('finite product certificate and five negative controls',()=>{
  const rows=scalarTrie();
  assert.deepEqual(certifyTrie(rows,step),{states:17652,checked:4519168,implementationStates:[0,1,2,3,4,5,6,7]});
  const mutants=[
    (s,b)=>s===0&&b===192?1:step(s,b),
    (s,b)=>s===5&&b===160?1:step(s,b),
    (s,b)=>s===7&&b===144?2:step(s,b),
    (s,b)=>s===-1&&b===65?0:step(s,b),
    (s,b)=>s===1&&b===128?1:step(s,b)
  ];
  for(const mutant of mutants)assert.throws(()=>certifyTrie(rows,mutant));
});

/* Java #2797 portable policy domain. Mechanical source translation only:
 * no native guest, descriptor minting, allocation, or resource claim. */
test('portable scalar and UTF-8 string policy correspondence',()=>{
  const alphabet=[['A',[65]],['Z',[90]],['a',[97]],['z',[122]],['0',[48]],
    ['é',[195,169]],['😀',[240,159,152,128]]];
  const strings=[];
  function gen(s,bs,n){
    strings.push([s,bs]);
    if(n)for(const [c,b] of alphabet)gen(s+c,bs.concat(b),n-1);
  }
  gen('',[],4);
  const schemas=[];
  for(let a=0;a<=4;a++)for(let b=a;b<=4;b++)for(let p=0;p<4;p++)schemas.push([a,b,p]);
  let comparisons=0,accepted=0,implications=0,malformed=0;
  for(const [s,bs] of strings){
    const n=Array.from(s).length;
    const vals=schemas.map(q=>{
      const [a,b,p]=q;
      const expected=n>=a&&n<=b&&(p===0||
        (p===1?/^[A-Za-z]*$/:p===2?/^[A-Z]*$/:/^[a-z]*$/).test(s));
      const got=validate(bs,a,b,p)===0;
      assert.equal(got,expected,JSON.stringify([s,q]));
      comparisons++;
      if(got)accepted++;
      return got;
    });
    for(let i=0;i<schemas.length;i++)if(vals[i])for(let j=0;j<schemas.length;j++){
      const [a,b,p]=schemas[i],[c,d,q]=schemas[j];
      if(a>=c&&b<=d&&(q===0||p===q||q===1&&(p===2||p===3))){
        assert.equal(vals[j],true,JSON.stringify([s,schemas[i],schemas[j]]));
        implications++;
      }
    }
  }
  // UTF-8 byte sequences representing invalid surrogate code points, analogous
  // to the five malformed UTF-16 Java inputs (not identical wire encodings).
  for(const bs of [[237,160,128],[237,176,128],[65,237,160,128],
      [237,176,128,97],[237,160,128,237,160,128]])
    for(const [a,b,p] of schemas){
      assert.equal(validate(bs,a,b,p),4);
      malformed++;
    }
  assert.deepEqual({inputs:strings.length,schemas:schemas.length,comparisons,accepted,implications,malformed},
    {inputs:2801,schemas:60,comparisons:168060,accepted:17626,implications:65430,malformed:300});
});
