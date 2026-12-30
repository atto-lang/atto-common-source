// Abstract ASCII diagnostic position model, not actual compiler execution.
import assert from 'node:assert/strict';
function positions(s, mode="correct"){
 let line=1,col=1,priorCR=false,out=[[line,col]];
 for(const c of s){
   if(c==="\r"&&mode!=="lf-only"){line++;col=1;}
   else if(c==="\n"){if(mode==="double-count"||!priorCR||mode==="lf-only")line++;col=1;}
   else col++;
   priorCR=c==="\r";
   out.push([line,col]);
 }
 return out;
}
function oracle(s){
 return Array.from({length:s.length+1},(_,i)=>{
   const rows=s.slice(0,i).replace(/\r\n/g,"\n").replace(/\r/g,"\n").split("\n");
   return [rows.length,rows.at(-1).length+1];
 });
}
let cases=0,boundaries=0,lfOnly=0,doubleCount=0;
const alphabet=["x"," ","\r","\n"];
for(let n=0;n<=8;n++)for(let k=0;k<4**n;k++){
 let q=k,s="";for(let i=0;i<n;i++){s+=alphabet[q%4];q=Math.floor(q/4);}
 const want=JSON.stringify(oracle(s));
 assert.equal(JSON.stringify(positions(s)),want,JSON.stringify(s));
 if(JSON.stringify(positions(s,"lf-only"))!==want)lfOnly++;
 if(JSON.stringify(positions(s,"double-count"))!==want)doubleCount++;
 cases++;boundaries+=n+1;
}
const receipt={cases,boundaries,lfOnly,doubleCount};
assert.deepEqual(receipt,{cases:87381,boundaries:757305,lfOnly:77540,doubleCount:31996});
console.log(JSON.stringify(receipt));
