import { test } from "node:test";
import { resolveForwardingCall } from "../src/forwarding-call-elimination-v1.mjs";
function runReferenceTests(resolve) {
  const body = () => ({kind:"body",signature:"checked-i64->i64",direct:true});
  const forward = target => ({...body(),kind:"forward",target,identityArguments:true,identityReturn:true,noExtraOperations:true,ownershipEquivalent:true,effectsEquivalent:true,frameUnobservable:true,linkagePermits:true});
  let cases=0,rewrites=0,controls=0;
  const check = (ok,msg) => {if(!ok) throw new Error(msg);};
  for(let code=0;code<625;code++){
    let n=code;const choices=[];const graph=new Map();
    for(let i=0;i<4;i++){let c=n%5;n=Math.floor(n/5);choices.push(c);graph.set(String(i),c===4?body():forward(String(c)));}
    for(let start=0;start<4;start++){
      let cur=start,steps=0;
      // Independent bounded execution: in a four-node deterministic graph,
      // a terminal is reached within four visits or no terminal is reachable.
      while(steps<4&&choices[cur]!==4){cur=choices[cur];steps++;}
      const expected=steps>0&&steps<4&&choices[cur]===4?String(cur):null;
      const actual=resolve(graph,String(start));
      check((actual?.target??null)===expected,`graph ${code}, start ${start}`);
      if(actual){check(actual.chain.length===steps,"chain length");rewrites++;}
      cases++;
    }
  }
  const graph=()=>new Map([["a",forward("b")],["b",body()]]);
  for(const flag of ["direct","identityArguments","identityReturn","noExtraOperations","ownershipEquivalent","effectsEquivalent","frameUnobservable","linkagePermits"]){
    for(const value of [false,undefined,1]){
      const g=graph();g.get("a")[flag]=value;check(resolve(g,"a")===null,flag);controls++;
    }
  }
  for(const change of [g=>g.delete("b"),g=>g.get("b").signature="different",g=>g.get("b").direct=false,g=>g.get("a").target="a",g=>g.set("b",forward("a")),g=>g.get("a").kind="unknown",g=>g.get("a").target=9,g=>g.get("a").signature=""]){
    const g=graph();change(g);check(resolve(g,"a")===null,"invalid graph");controls++;
  }
  const long=new Map();for(let i=0;i<65;i++)long.set(String(i),forward(String(i+1)));long.set("65",body());
  check(resolve(long,"0")===null,"default budget");controls++;
  check(resolve(long,"0",65)?.target==="65","explicit budget");controls++;
  for(const cap of [0,-1,1.5,Infinity,4097]){check(resolve(graph(),"a",cap)===null,"bad limit");controls++;}
  const original=graph();const snapshot=JSON.stringify([...original]);check(resolve(original,"a")?.target==="b"&&JSON.stringify([...original])===snapshot,"no mutation");controls++;
  return {cases,rewrites,controls};
}
test("bounded forwarding graph refinement and fail-closed controls", () => { console.log(runReferenceTests(resolveForwardingCall)); });
