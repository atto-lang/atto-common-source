// Corpus-byte/shape validation only. No backend execution or admission receipt.
import {readFileSync} from "node:fs";
function validate(data){
 const expect=(x,m)=>{if(!x)throw Error(m)};
 const patterns=[
 ["line-comment","// fake /*{EOL}pub fnc main(): int { return 42; }","return"],
 ["nested-block","/* outer{EOL}/* inner */ */ pub fnc main(): int { return 42; }","return"],
 ["trailing-line","pub fnc main(): int { return 42; } // inert /*{EOL}","return"],
 ["unterminated-block","/* outer{EOL}/* inner */ pub fnc main(): int { return 42; }","reject"]];
 const endings=[["lf","\n"],["cr","\r"],["crlf","\r\n"]];
 expect(data.schema==="atto-line-ending-guest-v1"&&data.status==="TEST_PLAN_NOT_EXECUTED"&&data.encoding==="ascii-bytes-hex","schema/status/encoding");
 expect(JSON.stringify(data.backends)===JSON.stringify(["java","rs","llvm","net","cranelift","wasm","js","forge","wasmtime"]),"backend inventory");
 expect(Array.isArray(data.cases)&&data.cases.length===12,"case count");
 const seen=new Set();let positive=0,negative=0;
 for(const c of data.cases){
   expect(!seen.has(c.id),"duplicate case");seen.add(c.id);
   const row=patterns.flatMap(([p,t,k])=>endings.map(([e,s])=>[p+"-"+e,t.replace("{EOL}",s),k])).find(x=>x[0]===c.id);
   expect(row&&typeof c.sourceHex==="string"&&/^(?:[0-7][0-9a-f])+$/.test(c.sourceHex),"case/encoding");
   const bytes=c.sourceHex.match(/../g).map(x=>parseInt(x,16));
   const source=String.fromCharCode(...bytes);
   expect(source===row[1],"exact source bytes");
   expect(JSON.stringify(c.expected)===JSON.stringify(row[2]==="return"?{kind:"return",value:42}:{kind:"reject",phase:"compile"}),"oracle");
   if(row[2]==="return")positive++;else negative++;
 }
 return {cases:seen.size,positive,negative,backends:data.backends.length};
}
const corpus=JSON.parse(readFileSync(new URL("../contracts/conformance/line-ending-guest-v1.json",import.meta.url),"utf8"));
console.log(JSON.stringify(validate(corpus)));
