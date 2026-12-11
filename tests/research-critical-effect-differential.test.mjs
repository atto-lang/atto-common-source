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

test("unknown metadata dominates known blocking and suspension, independent of dispatch order",()=>{
 const n=(name,effects,calls=[])=>({name,effects,calls,trusted:true});
 let comparisons=0;
 // All directed edges for 3 vertices; all subsets of two forbidden effects.
 // Independently compute reachability by enumerating simple paths.
 for(let mask=0;mask<512;mask++)for(let mode=0;mode<64;mode++){
  const adj=Array.from({length:3},(_,i)=>[0,1,2].filter(j=>mask&(1<<(3*i+j))));
  const nodes=adj.map((targets,i)=>n("f"+i,["pure",...(mode&(1<<(2*i))?["block"]:[]),...(mode&(2<<(2*i))?["suspend"]:[])],targets.length?[{sealed:true,targets:targets.map(j=>"f"+j)}]:[]));
  for(let root=0;root<3;root++){
   const reach=new Set();
   function visit(i,path){if(path.has(i))return;reach.add(i);for(const j of adj[i])visit(j,new Set([...path,i]));}
   visit(root,new Set());
   const effects=[...reach].flatMap(i=>nodes[i].effects);
   const expected=effects.includes("suspend")?"E_CRITICAL_SUSPENSION":effects.includes("block")?"E_CRITICAL_BLOCKING":"accept";
   assert.deepEqual(checkCriticalEffectClosure(nodes,"f"+root),{diagnostic:expected,reachable:[...reach].sort().map(i=>"f"+i)});comparisons++;
  }
 }
 assert.equal(comparisons,98304);
 for(const effects of [["block"],["suspend"],["block","suspend"]])for(const targets of [["known","missing"],["missing","known"]]){
  const nodes=[n("root",effects,[{sealed:true,targets}]),n("known",["pure"])];
  assert.equal(checkCriticalEffectClosure(nodes,"root").diagnostic,"E_EFFECT_UNKNOWN");
 }
});
