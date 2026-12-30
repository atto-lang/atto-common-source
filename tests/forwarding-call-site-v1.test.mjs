import { test } from "node:test";
import { planForwardingCall } from "../src/forwarding-call-elimination-v1.mjs";
function checkCallSiteRefinement(plan) {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const body = () => ({kind:"body",signature:"checked",direct:true});
  const forward = target => ({...body(),kind:"forward",target,identityArguments:true,identityReturn:true,noExtraOperations:true,ownershipEquivalent:true,effectsEquivalent:true,frameUnobservable:true,linkagePermits:true});
  const site = target => ({caller:"caller",site:"entry:7",target,signature:"checked",direct:true,framePolicy:"elide",operands:["ssa.8","ssa.3","ssa.8"],result:"ssa.9"});
  let cases=0,rewrites=0,controls=0;
  for(let code=0;code<625;code++){
    let n=code; const edges=[], graph=new Map();
    for(let i=0;i<4;i++){const c=n%5;n=Math.floor(n/5);edges.push(c);graph.set(String(i),c===4?body():forward(String(c)));}
    for(let start=0;start<4;start++){
      let cur=start,hops=0;
      while(hops<4&&edges[cur]!==4){cur=edges[cur];hops++;}
      const terminates=hops>0&&hops<4&&edges[cur]===4;
      for(let mask=0;mask<16;mask++){
        const input=site(String(start)), before=JSON.stringify(input);
        const admit=c=>Boolean(mask&(1<<Number(c.target)));
        const expected=terminates&&Boolean(mask&(1<<start))&&Boolean(mask&(1<<cur));
        const actual=plan(graph,input,admit);
        check(Boolean(actual)===expected,"admission mismatch");
        check(JSON.stringify(input)===before,"mutated source call");
        if(actual){
          check(actual.call.target===String(cur)&&actual.chain.length===hops,"endpoint");
          check(JSON.stringify(actual.call.operands)===JSON.stringify(input.operands),"operand order or multiplicity");
          for(const key of ["caller","site","signature","direct","framePolicy","result"])check(actual.call[key]===input[key],"metadata "+key);
          check(Object.isFrozen(actual.call)&&Object.isFrozen(actual.call.operands)&&Object.isFrozen(actual.chain),"mutable proposal");
          rewrites++;
        }
        cases++;
      }
    }
  }
  const graph=new Map([["a",forward("b")],["b",body()]]);
  for(const patch of [{direct:false},{framePolicy:"preserve"},{framePolicy:undefined},{signature:"wrong"},{caller:""},{site:""},{target:"missing"},{operands:[,"ssa.1"]},{operands:[1]},{operands:null}]){
    check(plan(graph,{...site("a"),...patch},()=>true)===null,"invalid site");
    controls++;
  }
  for(const admit of [undefined,()=>1,()=>false,c=>c.target==="a",c=>c.target==="b",()=>{throw Error("checker failed");},c=>{c.operands.push("bad");return true;}]){
    check(plan(graph,site("a"),admit)===null,"invalid admission");
    controls++;
  }
  const empty={...site("a"),operands:[]};
  check(plan(graph,empty,()=>true)?.call.operands.length===0,"zero argument forwarding");
  controls++;
  return {cases,rewrites,controls};
}
test("bounded forwarding call-site refinement", () => { console.log(checkCallSiteRefinement(planForwardingCall)); });
