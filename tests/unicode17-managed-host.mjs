// Host qualification: generated implementations, not Atto compiler/guest execution.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {emitManaged} from '../scripts/emit-unicode17-managed.mjs';
const dir=resolve(process.argv[2]);
const data=JSON.parse(readFileSync(new URL('../contracts/unicode/xid-ranges-17.0.0.json',import.meta.url),'utf8'));
const code=emitManaged(data);
assert.deepEqual(emitManaged(data),code);
for(const [name,text] of [['xid17.mjs',code.js],['Xid17.java',code.java],['Xid17.cs',code.cs]])writeFileSync(join(dir,name),text,{flag:'wx'});
const oracle=new Uint8Array(0x110000);
for(const [name,bit] of [['XID_Start',1],['XID_Continue',2]])
  for(const [lo,hi] of data.properties[name])for(let i=lo;i<=hi;i++)oracle[i]|=bit;
writeFileSync(join(dir,'oracle.bin'),oracle,{flag:'wx'});
const {xidStart,xidContinue}=await import(pathToFileURL(join(dir,'xid17.mjs')).href);
for(let i=0;i<oracle.length;i++){
  assert.equal(xidStart(i),!!(oracle[i]&1));
  assert.equal(xidContinue(i),!!(oracle[i]&2));
}
for(const cp of [-1,0x110000,0xd800,0xdfff,0x7fffffff,1.5,NaN,Infinity,'65',null]){
  assert.equal(xidStart(cp),false);assert.equal(xidContinue(cp),false);
}
console.log('JS_HOST_ONLY comparisons=2228224; invalid=20');
writeFileSync(join(dir,'CheckXid.java'),"import java.nio.file.*;\npublic class CheckXid {\n  public static void main(String[] args) throws Exception {\n    byte[] expected = Files.readAllBytes(Path.of(args[0]));\n    if(expected.length!=0x110000)throw new AssertionError();\n    for(int cp=0;cp<expected.length;cp++){\n      if(Xid17.xidStart(cp)!=((expected[cp]&1)!=0)||Xid17.xidContinue(cp)!=((expected[cp]&2)!=0))\n        throw new AssertionError(cp);\n    }\n    for(int cp:new int[]{-1,0x110000,0xd800,0xdfff,Integer.MAX_VALUE})\n      if(Xid17.xidStart(cp)||Xid17.xidContinue(cp))throw new AssertionError(cp);\n    System.out.println(\"JVM_HOST_ONLY comparisons=2228224; invalid=10\");\n  }\n}\n",{flag:'wx'});
writeFileSync(join(dir,'Program.cs'),"using System;\nusing System.IO;\ninternal static class Program {\n  public static void Main(string[] args) {\n    byte[] expected=File.ReadAllBytes(args[0]);\n    if(expected.Length!=0x110000)throw new Exception(\"oracle size\");\n    for(int cp=0;cp<expected.Length;cp++){\n      if(Xid17.xidStart(cp)!=((expected[cp]&1)!=0)||Xid17.xidContinue(cp)!=((expected[cp]&2)!=0))\n        throw new Exception(\"membership \"+cp);\n    }\n    foreach(int cp in new int[]{-1,0x110000,0xd800,0xdfff,int.MaxValue})\n      if(Xid17.xidStart(cp)||Xid17.xidContinue(cp))throw new Exception(\"invalid scalar\");\n    Console.WriteLine(\"CLR_HOST_ONLY comparisons=2228224; invalid=10\");\n  }\n}\n",{flag:'wx'});
