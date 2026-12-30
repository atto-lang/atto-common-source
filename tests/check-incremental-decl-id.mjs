import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canonicalDeclId} from '../experiments/incremental-decl-id.mjs';
const decode=s=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.from(s,'hex'));
const seq=s=>s?s.split(',').map(decode):[];
let count=0;
const keys=new Set();
for(const line of readFileSync(process.argv[2],'utf8').trimEnd().split('\n')){
 const [p,sk,s,e,k,n,o,expected]=line.split('\t');
 const actual=Buffer.from(canonicalDeclId({package_instance:decode(p),scope_kind:sk,scope:decode(s),enclosing:seq(e),kind:k,name:decode(n),overload:seq(o)})).toString('hex');
 assert.equal(actual,expected);assert.ok(!keys.has(actual));keys.add(actual);count++;
}
assert.equal(count,13440);
const base={package_instance:'workspace:shop',scope_kind:'namespace',scope:'a.b',enclosing:[],kind:'function',name:'send',overload:[]};
for(const patch of [{scope_kind:'unknown'},{scope:'a..b'},{scope:'a\n'},{package_instance:''},{name:'\ud800'},{name:'x\0y'},{name:'𐐀'.repeat(129)},{overload:['']},{enclosing:Array(129).fill('a')},{scope_kind:'file',scope:'../a.atto'},{scope_kind:'file',scope:'/a.atto'},{scope_kind:'file',scope:'x\\a.atto'},{overload:Array(128).fill('a'.repeat(4096))}]){
 assert.throws(()=>canonicalDeclId({...base,...patch}));
}
console.log('Node: '+count+' exact canonical byte matches; 13 invalid controls denied');
