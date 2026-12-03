import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../stdlib/core/unicode.atto',import.meta.url),'utf8');
// Host translation restricted to checked scalar source. Not guest lowering.
const js=source.replace('return value / 64;', 'return Math.trunc(value / 64);').replace(/^\/\/.*$/gm,'')
 .replace(/pub fnc (\w+)\(([^)]*)\) -> (?:int|bool) \{/g,(_,n,args)=>'function '+n+'('+args.replace(/\bint /g,'')+') {')
 .replace(/if (.*?) then return (.*?); fi/g,'if ($1) { return $2; }')
 .replace(/if (.*?) then/g,'if ($1) {').replace(/\bfi\b/g,'}');
assert.doesNotMatch(js,/\b(?:pub|fnc|then|fi|new|import)\b/);
const {utf8_scalar_width:width,utf8_scalar_octet:octet,utf8_scalar_decode:decode}=Function(js+';return {utf8_scalar_width,utf8_scalar_octet,utf8_scalar_decode};')();
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const staged=b=>decode(b.length,b[0]??-1,b[1]??-1,b[2]??-1,b[3]??-1);
function oracle(b){try{const s=[...dec.decode(Uint8Array.from(b))];return s.length===1?s[0].codePointAt(0):-1}catch{return -1}}
test('every scalar: exact bytes, staged roundtrip and rejected extra byte',()=>{
 let count=0;
 for(let cp=0;cp<=0x10ffff;cp++){
   if(cp>=0xd800&&cp<=0xdfff){assert.equal(width(cp),-1);assert.equal(octet(cp,0),-1);continue}
   const b=enc.encode(String.fromCodePoint(cp));assert.equal(width(cp),b.length);
   for(let i=0;i<b.length;i++)assert.equal(octet(cp,i),b[i]);
   assert.equal(octet(cp,b.length),-1);assert.equal(staged(b),cp);count++;
 }
 assert.equal(count,1112064);
});
test('all one/two-byte input and deterministic three/four-byte differential corpus',()=>{
 let count=0,seed=123456789;
 function check(b){assert.equal(staged(b),oracle(b));count++}
 for(let a=0;a<256;a++){check([a]);for(let b=0;b<256;b++)check([a,b])}
 for(let i=0;i<100000;i++){const b=[];for(let k=0;k<3+(i&1);k++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;b.push(seed>>>24)}check(b)}
 assert.equal(count,165792);
});
test('invalid scalar, width, padding and boundary inputs',()=>{
 for(const cp of [-2147483648,-1,0x110000,2147483647]){assert.equal(width(cp),-1);assert.equal(octet(cp,0),-1)}
 for(const w of [-1,0,5,2147483647])assert.equal(decode(w,65,-1,-1,-1),-1);
 for(const b of [[0,0,-1,-1],[1,0,0,-1],[1,0,-1,0],[2,194,128,0],[3,224,160,128,0],[4,244,144,128,128],[4,240,128,128,128],[3,237,160,128,-1],[2,193,191,-1,-1],[1,256,-1,-1,-1]])assert.equal(decode(...b),-1);
 assert.equal(decode(1,0,-1,-1,-1),0);
 assert.equal(decode(3,239,187,191,-1),0xfeff);
 assert.equal(decode(4,244,143,191,191),0x10ffff);
 assert.equal(octet(0,-1),-1);
});
