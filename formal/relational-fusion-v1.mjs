// Bounded host model; not compiled Atto or optimizer execution.
function checkFusion(){
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const valid=x=>Number.isInteger(x)&&x>=0&&x<=2;
 const and=(a,b)=>!valid(a)||!valid(b)?-1:a===0||b===0?0:a===1&&b===1?1:2;
 const or=(a,b)=>!valid(a)||!valid(b)?-1:a===1||b===1?1:a===0&&b===0?0:2;
 const not=a=>!valid(a)?-1:a===2?2:1-a;
 const keep=a=>!valid(a)?-1:a===1?1:0;
 const andTable=[[0,0,0],[0,1,2],[0,2,2]],orTable=[[0,1,2],[1,1,1],[2,1,2]];
 let vectors=0,rows=0,truthCases=0,invalid=0,controls=0;
 for(let a=0;a<3;a++)for(let b=0;b<3;b++){
  check(and(a,b)===andTable[a][b]&&or(a,b)===orTable[a][b],"truth table");truthCases++;
  for(let c=0;c<3;c++){check(and(and(a,b),c)===and(a,and(b,c)),"association");truthCases++}
 }
 for(let a=-3;a<=5;a++)for(let b=-3;b<=5;b++)if(!valid(a)||!valid(b)){
   check(and(a,b)===-1&&or(a,b)===-1,"invalid pair");invalid++;
 }
 for(let a=-3;a<=5;a++){check(not(a)===(valid(a)?[1,0,2][a]:-1)&&keep(a)===(valid(a)?[0,1,0][a]:-1),"unary");truthCases++}
 for(let n=0;n<=5;n++)for(let code=0;code<9**n;code++){
   const input=Array.from({length:n},(_,i)=>{const k=Math.floor(code/9**i)%9;return {i,a:Math.floor(k/3),b:k%3}});
   const sequential=input.filter(r=>r.a===1).filter(r=>r.b===1).map(r=>r.i);
   const fused=input.filter(r=>keep(and(r.a,r.b))===1).map(r=>r.i);
   check(sequential.length===fused.length&&sequential.every((x,i)=>x===fused[i]),"stable ordinal equivalence");
   vectors++;rows+=n;
 }
 const input=[0,1,2],log=[];
 input.filter(x=>{log.push("p"+x);return x>0}).filter(x=>{log.push("q"+x);return true});
 const fusedLog=[];input.filter(x=>{fusedLog.push("p"+x);return x>0&&(fusedLog.push("q"+x),true)});
 check(log.join()!==fusedLog.join(),"effectful fusion must not be admitted");controls++;
 check(or(2,not(2))===2,"excluded middle not valid with unknown");controls++;
 check(and(0,99)===-1,"invalid input not swallowed by false");controls++;
 const guard=(a,b)=>a&&b();
 let calls=0;
 const callback=()=>{calls++;return true};
 check(guard(false,callback)===false&&calls===0,"false suppresses callback");
 check(guard(true,callback)===true&&calls===1,"true invokes callback exactly once");controls++;
 const eager=(a,b)=>{const value=b();return a&&value};
 check(eager(false,callback)===false&&calls===2,"eager mutant exposes forbidden callback");controls++;
 return {vectors,rows,truthCases,invalid,controls,evidence:"HOST_MODEL_ONLY"};
}
console.log(JSON.stringify(checkFusion()));
