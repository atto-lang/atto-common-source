// Test the existing closed-world effect oracle (not a production compiler).
import test from "node:test";
import assert from "node:assert/strict";
import {checkCriticalEffectClosure} from "../models/critical-effect-closure-v1.mjs";
function differential(inspect){
 const eq=(a,b,msg)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(msg+JSON.stringify({a,b}));};
 let compared=0;
 for(let edges=0;edges<512;edges++)for(let modes=0;modes<27;modes++){
   const kinds=["pure","block","suspend"], nodes=[];
   for(let i=0;i<3;i++){
     const targets=[];for(let j=0;j<3;j++)if(edges&(1<<(3*i+j)))targets.push("f"+j);
     nodes.push({name:"f"+i,effects:[kinds[Math.floor(modes/3**i)%3]],calls:targets.length?[{sealed:true,targets}]:[],trusted:true});
   }
   const reach=Array.from({length:3},(_,i)=>Array.from({length:3},(_,j)=>i===j||!!(edges&(1<<(i*3+j)))));
   for(let k=0;k<3;k++)for(let i=0;i<3;i++)for(let j=0;j<3;j++)reach[i][j] ||= reach[i][k]&&reach[k][j];
   for(let i=0;i<3;i++){
     const reachable=nodes.filter((_,j)=>reach[i][j]);const effect=reachable.some(n=>n.effects[0]==="suspend")?"E_CRITICAL_SUSPENSION":reachable.some(n=>n.effects[0]==="block")?"E_CRITICAL_BLOCKING":"accept";
     eq(inspect(nodes,"f"+i),{diagnostic:effect,reachable:reachable.map(n=>n.name)},"closure disagreement");compared++;
   }
 }
 eq(compared,41472,"case census");
 const node=(name,calls=[])=>({name,effects:["pure"],calls,trusted:true});
 for(const calls of [[{sealed:false,targets:["f1"]}],[{sealed:true,targets:["missing"]}],[{sealed:true,targets:[]}]]){
   eq(inspect([node("f0",calls),node("f1")],"f0").diagnostic,"E_EFFECT_UNKNOWN","unresolved target");
 }
 eq(inspect([node("f0",[{sealed:true,targets:["f1","f2"]}]),node("f1"),node("f2")],"f0",{maxEdges:1}).diagnostic,"E_EFFECT_UNKNOWN","budget");
 return compared;
}
test("recursive effect closure agrees with independent graph reachability",()=>assert.equal(differential(checkCriticalEffectClosure),41472));
