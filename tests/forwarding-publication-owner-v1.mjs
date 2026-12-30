import assert from "node:assert/strict";
import { createForwardingPublisher } from "../src/forwarding-publication-owner-v1.mjs";
function make() {
  const functions = new Map(), calls = [], signature = "i64->i64";
  for (let i=0;i<2;i++) {
    functions.set("leaf"+i,Object.freeze({kind:"body",signature,direct:true}));
    functions.set("w"+i,Object.freeze({kind:"forward",signature,direct:true,target:"leaf"+i,identityArguments:true,identityReturn:true,noExtraOperations:true,ownershipEquivalent:true,effectsEquivalent:true,frameUnobservable:true,linkagePermits:true}));
    calls.push(Object.freeze({caller:"entry",site:"s"+i,target:"w"+i,signature,direct:true,framePolicy:"elide",operands:Object.freeze(["x"+i])}));
  }
  return Object.freeze({revision:0,functions,calls:Object.freeze(calls)});
}
let transitions=0,commits=0;
for(let history=0;history<46656;history++) {
  const initial=make(),owner=createForwardingPublisher(initial),tickets=[null,null];
  const model=[null,null];let revision=0,mask=0,code=history;
  for(let step=0;step<6;step++,code=Math.floor(code/6)) {
    const event=code%6,site=event%2,before=owner.snapshot();
    if(event<2) {
      const valid=(mask&(1<<site))===0;
      tickets[site]=owner.prepare([site],()=>true);
      model[site]=valid?revision:null;
      assert.equal(tickets[site]!==null,valid);
    } else if(event<4) {
      const valid=model[site]!==null&&model[site]===revision;
      model[site]=null;
      assert.equal(owner.commit(tickets[site]),valid);
      if(valid){revision++;mask|=1<<site;commits++;}
      else assert.equal(owner.snapshot(),before);
    } else {
      const valid=model[site]!==null;
      model[site]=null;
      assert.equal(owner.discard(tickets[site]),valid);
      assert.equal(owner.snapshot(),before);
    }
    const actual=owner.snapshot();
    assert.equal(actual.revision,revision);
    for(let i=0;i<2;i++)assert.equal(actual.calls[i].target,(mask&(1<<i)?"leaf":"w")+i);
    assert.equal(initial.revision,0);
    assert.deepEqual(initial.calls.map(c=>c.target),["w0","w1"]);
    transitions++;
  }
}
const initial=make(),a=createForwardingPublisher(initial),b=createForwardingPublisher(initial);
const ticket=a.prepare([0],()=>true),other=a.prepare([1],()=>true);
assert.equal(b.commit(ticket),false);
assert.equal(b.discard(ticket),false);
assert.equal(b.commit(Object.freeze({})),false);
assert.equal(a.commit(ticket),true);
assert.equal(a.commit(ticket),false);
assert.equal(a.commit(other),false);
assert.equal(a.discard(other),false);
assert.equal(a.prepare([0],()=>true),null);
assert.equal(b.snapshot(),initial);
assert.equal(a.commit(a.prepare([1],()=>true)),true);
assert.equal(a.snapshot().revision,2);
console.log(JSON.stringify({histories:46656,transitions,commits,controls:11}));
