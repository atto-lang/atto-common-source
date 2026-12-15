// Abstract bounded model: execute with node. No real QueryEngine, SHA collision,
// persistence, concurrency, or compiler proof. Null denotes absent contract.
function verify(){
 // Abstract single-threaded two-target empty-link model. No compiler/cache proof.
 const targets=["llvm","wasm"], versions=[null,"a","b"];
 const key=(t,v)=>v===null?null:JSON.stringify(["incremental-demo-v5",t,v]);
 const legacy=(t,v)=>JSON.stringify(["incremental-demo-v4",t,[]]);
 function step(state,edits,requests,mutant){
   const next={...state,...edits};
   const valid=requests.every(t=>next[t]!==null);
   const result=valid?next:mutant==="partial-publication"?next:state;
   const ids=targets.map(t=>mutant==="omit-toolchain"?legacy(t,result[t]):key(t,result[t]));
   return {valid:mutant==="allow-missing"?true:valid,result,ids};
 }
 let cases=0,checks=0,mutations=[0,0,0];
 for(const a of versions)for(const b of versions){
   const state={llvm:a,wasm:b};
   for(const ea of [undefined,...versions])for(const eb of [undefined,...versions]){
     const edits={};if(ea!==undefined)edits.llvm=ea;if(eb!==undefined)edits.wasm=eb;
     for(const requests of [["llvm"],["wasm"],targets]){
       const expected={llvm:ea===undefined?a:ea,wasm:eb===undefined?b:eb};
       const ok=requests.every(t=>expected[t]!==null);
       const published=ok?expected:state;
       function assertions(x){
         return [
           x.valid===ok,
           targets.every(t=>x.result[t]===published[t]),
           targets.every((t,i)=>x.ids[i]===key(t,published[t])),
           !ok?targets.every((t,i)=>x.ids[i]===key(t,state[t])):true,
           ok?targets.every((t,i)=>published[t]===state[t]||x.ids[i]!==key(t,state[t])):true
         ];
       }
       const v=assertions(step(state,edits,requests,""));
       if(v.some(x=>!x))throw Error("model violation");
       cases++;checks+=v.length;
       ["partial-publication","omit-toolchain","allow-missing"].forEach((m,i)=>{if(assertions(step(state,edits,requests,m)).some(x=>!x))mutations[i]++});
     }
   }
 }
 if(mutations.some(n=>n===0))throw Error("mutation survived");
 return {cases,checks,mutations};
}
console.log(JSON.stringify(verify()));
