// Bounded abstract trivia scanner, not a production lexer or full token oracle.
// Alphabet omits literals, Unicode, offsets, and production resource limits.
import assert from "node:assert/strict";
function scan(s, raw) {
  let i=0, depth=0, line=false, out="";
  while(i<s.length){
    const c=s[i], d=s[i+1];
    if(line){
      if(c==="\n" || (raw&&c==="\r"))line=false;
      else{i++;continue;}
    }
    if(depth){
      if(c==="/"&&d==="*"){depth++;i+=2;continue;}
      if(c==="*"&&d==="/"){depth--;i+=2;continue;}
      i++;continue;
    }
    if(c==="/"&&d==="/"){line=true;i+=2;continue;}
    if(c==="/"&&d==="*"){depth=1;i+=2;continue;}
    if(c!=="\n"&&c!=="\r"&&c!==" ")out+=c;
    i++;
  }
  return depth?null:out;
}
const alphabet=["/","*","\r","\n","x"," "];
let cases=0,lfOnlyDifferences=0;
for(let n=0;n<=7;n++)for(let k=0;k<6**n;k++){
 let q=k,s="";for(let i=0;i<n;i++){s+=alphabet[q%6];q=Math.floor(q/6);}
 const a=scan(s,true),b=scan(s.replace(/\r\n/g,"\n").replace(/\r/g,"\n"),false);
 assert.equal(a,b,JSON.stringify(s));
 if(scan(s,false)!==b)lfOnlyDifferences++;
 cases++;
}
assert.equal(cases,335923);
assert.equal(lfOnlyDifferences,5615);
console.log(JSON.stringify({cases,lfOnlyDifferences}));
