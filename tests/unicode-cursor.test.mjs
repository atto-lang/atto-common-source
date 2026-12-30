import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../stdlib/core/unicode.atto',import.meta.url),'utf8');
const js=source.replace('return value / 64;', 'return Math.trunc(value / 64);')
 .replace(/^\/\/.*$/gm,'')
 .replace(/pub fnc (\w+)\(([^)]*)\) -> (?:int|bool) \{/g,(_,n,args)=>'function '+n+'('+args.replace(/\bint /g,'')+') {')
 .replace(/if (.*?) then return (.*?); fi/g,'if ($1) { return $2; }')
 .replace(/if (.*?) then/g,'if ($1) {').replace(/\bfi\b/g,'}');
assert.doesNotMatch(js,/\b(?:pub|fnc|then|fi|new|import)\b/);
const {utf8_view_extent:view,utf8_cursor_probe:probe,utf8_cursor_width:width,utf8_cursor_advance:advance}=Function(js+';return {utf8_view_extent,utf8_cursor_probe,utf8_cursor_width,utf8_cursor_advance};')();
const limit=2**32;
test('nested allocation extent oracle across small domain and widened boundary',()=>{
 let n=0;
 for(let cap=-1;cap<=9;cap++)for(let base=-1;base<=10;base++)for(let size=-1;size<=10;size++)for(let rel=-1;rel<=10;rel++)for(let len=-1;len<=10;len++){
   const expected=cap>=0&&base>=0&&size>=0&&rel>=0&&len>=0&&base+size<=cap&&rel+len<=size;
   assert.equal(view(cap,base,size,rel,len),expected);n++;
 }
 assert.equal(n,228096);
 assert.equal(view(limit,limit-4,4,3,1),true);
 assert.equal(view(limit,limit-4,4,4,0),true);
 assert.equal(view(limit,limit-4,4,4,1),false);
 assert.equal(view(limit,limit-3,4,0,1),false);
 assert.equal(view(limit+1,0,0,0,0),false);
 assert.equal(view(limit,Number.MAX_SAFE_INTEGER,1,0,1),false);
});
test('every lead byte, remaining length and end-of-view cursor',()=>{
 let n=0;
 for(let len=0;len<=8;len++)for(let pos=-1;pos<=9;pos++)for(let b=-1;b<=256;b++){
   const p=pos<0||pos>len?-1:pos===len?0:1;
   assert.equal(probe(len,pos),p);
   const want=b>=0&&b<=127?1:b>=194&&b<=223?2:b>=224&&b<=239?3:b>=240&&b<=244?4:-1;
   assert.equal(width(len,pos,b),p===1&&want>0&&want<=len-pos?want:-1);n++;
 }
 assert.equal(n,25542);
 assert.equal(probe(limit,limit),0);assert.equal(probe(limit+1,0),-1);
 assert.equal(width(limit,limit-1,65),1);assert.equal(width(limit,limit-1,194),-1);
 assert.equal(advance(limit,limit-4,4,244,143,191,191),limit);
 assert.equal(advance(limit,limit,1,65,-1,-1,-1),-1);
});
test('every scalar with staged bytes, exact remaining size and one-byte-short view',()=>{
 const encoder=new TextEncoder();let n=0;
 for(let cp=0;cp<=0x10ffff;cp++){
   if(cp>=0xd800&&cp<=0xdfff)continue;
   const b=encoder.encode(String.fromCodePoint(cp)),w=b.length,st=[b[0],b[1]??-1,b[2]??-1,b[3]??-1];
   assert.equal(advance(w,0,w,...st),w);
   assert.equal(advance(w-1,0,w,...st),-1);
   assert.equal(advance(limit,limit-w,w,...st),limit);n++;
 }
 assert.equal(n,1112064);
});
test('malformed and mismatched staged octets never commit cursor',()=>{
 for(const [w,...b] of [[1,65,0,-1,-1],[2,193,191,-1,-1],[3,237,160,128,-1],[4,244,144,128,128],[4,240,159,152,-1],[3,194,128,128,-1],[0,65,-1,-1,-1],[-1,65,-1,-1,-1]])assert.equal(advance(8,2,w,...b),-1);
});
