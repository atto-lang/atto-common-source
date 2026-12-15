import {publishForwardingBatch as publish} from "../src/forwarding-batch-publication-v1.mjs";
import assert from "node:assert/strict";
const sig="i64->i64";
function make(mask,revision=0){
  const functions=new Map(),calls=[];
  for(let i=0;i<3;i++){
    functions.set("leaf"+i,Object.freeze({kind:"body",signature:sig,direct:true}));
    functions.set("w"+i,Object.freeze({kind:"forward",signature:sig,direct:true,target:"leaf"+i,identityArguments:true,identityReturn:true,noExtraOperations:true,ownershipEquivalent:true,effectsEquivalent:true,frameUnobservable:!(mask&(1<<i)),linkagePermits:true}));
    calls.push(Object.freeze({caller:"entry",site:"s"+i,target:"w"+i,signature:sig,direct:true,framePolicy:"elide",operands:Object.freeze(["x"+i])}));
  }
  return Object.freeze({revision,functions,calls:Object.freeze(calls)});
}
const selections=[[],[-1],[3],[0.5],[undefined],new Array(1)];
for(let n=1;n<=3;n++)for(let code=0;code<3**n;code++){
  let value=code;const sites=[];
  for(let j=0;j<n;j++){sites.push(value%3);value=Math.floor(value/3);}
  selections.push(sites);
}
let cases=0,accepted=0,rejected=0;
for(let mask=0;mask<8;mask++)for(let deny=0;deny<8;deny++)for(const expected of [0,1])for(const sites of selections){
  const s=make(mask),original=s.calls;
  const admit=c=>!(deny&(1<<Number(c.site.slice(1))));
  const valid=expected===0&&sites.length>0&&new Set(sites).size===sites.length&&Array.from(sites).every(i=>Number.isInteger(i)&&i>=0&&i<3&&!(mask&(1<<i))&&!(deny&(1<<i)));
  const out=publish(s,expected,sites,admit);
  assert.equal(s.calls,original);
  assert.equal(s.revision,0);
  assert.ok(s.calls.every((c,i)=>c.target==="w"+i));
  if(valid){
    accepted++;
    assert.notEqual(out,s);assert.equal(out.revision,1);assert.equal(out.functions,s.functions);
    assert.ok(Object.isFrozen(out)&&Object.isFrozen(out.calls));
    for(let i=0;i<3;i++){
      const a=out.calls[i],b=s.calls[i];
      if(sites.includes(i)){
        assert.equal(a.target,"leaf"+i);
        assert.deepEqual({...a,target:b.target},b);
      }else assert.equal(a,b);
    }
    assert.equal(publish(out,0,sites,admit),out);
  }else{rejected++;assert.equal(out,s);}
  cases++;
}
let controls=0;
const s=make(0);
const first=publish(s,0,[0],()=>true);
assert.equal(publish(first,0,[1],()=>true),first);controls++;
const second=publish(first,1,[1],()=>true);
assert.equal(second.revision,2);assert.equal(second.calls[0],first.calls[0]);assert.equal(second.calls[1].target,"leaf1");controls++;
assert.equal(publish(s,0,[0,1],c=>{if(c.site==="s1")throw Error("checker failed");return true;}),s);controls++;
const exhausted=make(0,Number.MAX_SAFE_INTEGER);
assert.equal(publish(exhausted,exhausted.revision,[0],()=>true),exhausted);controls++;
const duplicate=Object.freeze({...s,calls:Object.freeze([s.calls[0],s.calls[0]])});
assert.equal(publish(duplicate,0,[0],()=>true),duplicate);controls++;
assert.equal(publish(s,0,[0,1],()=>true,0),s);controls++;
assert.equal(publish(s,0,[0],()=>1),s);controls++;
console.log(JSON.stringify({cases,accepted,rejected,controls}));
