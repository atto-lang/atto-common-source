// Bounded abstract publication model; not production MIR or an unbounded proof.
function runPublicationCensus(){
  // Abstract, trusted immutable compiler snapshot. No production MIR integration.
  const original=Object.freeze({revision:1,caller:"c",site:"s",target:"wrapper",operands:Object.freeze(["x","y","x"]),signature:"sig",framePolicy:"elide",linkage:1});
  const proposal=Object.freeze({...original,replacement:"terminal"});
  const dimensions=["revision","caller","site","target","operands","signature","framePolicy","linkage","validated"];
  const variants=[2,"other","other","other",Object.freeze(["x","x","y"]),"other","preserve",2,false];
  const equalArgs=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
  function publish(snapshot,p,validated,omit=""){
    const checks={revision:snapshot.revision===p.revision,caller:snapshot.caller===p.caller,site:snapshot.site===p.site,target:snapshot.target===p.target,operands:equalArgs(snapshot.operands,p.operands),signature:snapshot.signature===p.signature,framePolicy:snapshot.framePolicy===p.framePolicy&&p.framePolicy==="elide",linkage:snapshot.linkage===p.linkage,validated:validated===true};
    if(!dimensions.every(k=>k===omit||checks[k]))return snapshot;
    return Object.freeze({...snapshot,target:p.replacement});
  }
  const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
  let histories=0,published=0,rejected=0;const mutants=Object.fromEntries(dimensions.map(k=>[k,0]));
  for(let mask=0;mask<512;mask++){
    const s={...original};let valid=true;
    for(let i=0;i<dimensions.length;i++)if(mask&(1<<i)){if(i===8)valid=false;else s[dimensions[i]]=variants[i];}
    Object.freeze(s);const before=JSON.stringify(s);const next=publish(s,proposal,valid);
    assert(JSON.stringify(s)===before,"input mutation");
    if(mask===0){assert(next!==s&&next.target==="terminal","valid publication");assert(dimensions.slice(0,8).filter(k=>k!=="target").every(k=>next[k]===s[k]),"metadata changed");published++;}
    else{assert(next===s,"rejection not atomic");rejected++;}
    for(const k of dimensions)if(mask!==0&&publish(s,proposal,valid,k)!==s)mutants[k]++;
    histories++;
  }
  for(const k of dimensions)assert(mutants[k]===1,"omission control "+k);
  // A proposal may not be reused after the target has changed.
  const applied=publish(original,proposal,true);assert(publish(applied,proposal,true)===applied,"replayed proposal");
  return {histories,published,rejected,mutants,replayControls:1};
}
console.log(JSON.stringify(runPublicationCensus()));

import { planForwardingCall } from "../src/forwarding-call-elimination-v1.mjs";
function runTraceCensus(plan) {
  const sig = "i64,i64,i64->i64";
  const operandIds = ["x", "y", "z"];
  const call = {caller:"entry",site:"call0",target:"w0",signature:sig,direct:true,framePolicy:"elide",operands:operandIds};
  const assert = (p, m) => { if (!p) throw new Error(m); };
  let cases=0, rewritten=0, retained=0, equivalent=0;
  const mutants={reverseOperands:0,duplicateEvaluation:0,dropFrame:0,ignoreTrap:0};
  // Inputs are abstract expressions; their effects occur at the original caller,
  // before entering a forwarding frame. This is not an Atto source interpreter.
  function evaluate(target, operands, values, trap, outcome, mask, length, defect="") {
    const trace=[], args=[];
    for(let i=0;i<operands.length;i++){
      const id=operands[i], index=operandIds.indexOf(id);
      trace.push("arg:"+id);
      if(defect==="duplicateEvaluation"&&i===0)trace.push("arg:"+id);
      if(index===trap&&defect!=="ignoreTrap")return [trace,["argument-trap",id]];
      args.push(values[index]);
    }
    if(target==="w0")for(let i=0;i<length;i++)if(mask&(1<<i))trace.push("frame:w"+i);
    trace.push("terminal");
    return [trace,outcome==="return"?["return",args[0]+3*args[1]+7*args[2]]:[outcome]];
  }
  for(let length=1;length<=4;length++)for(let mask=0;mask<(1<<length);mask++){
    const functions=new Map([["leaf",{kind:"body",signature:sig,direct:true}]]);
    for(let i=0;i<length;i++)functions.set("w"+i,{kind:"forward",signature:sig,direct:true,target:i+1===length?"leaf":"w"+(i+1),identityArguments:true,identityReturn:true,noExtraOperations:true,ownershipEquivalent:true,effectsEquivalent:true,frameUnobservable:!(mask&(1<<i)),linkagePermits:true});
    for(let n=0;n<27;n++){
      const values=[n%3-1,Math.floor(n/3)%3-1,Math.floor(n/9)-1];
      for(const trap of [-1,0,1,2])for(const outcome of ["return","terminal-trap","diverges"]){
        const p=plan(functions,call,()=>true);
        assert(Boolean(p)===(mask===0),"frame admission mismatch");
        if(p){assert(p.call.target==="leaf"&&p.chain.length===length,"invalid target/chain");rewritten++;}else retained++;
        const baseline=evaluate("w0",operandIds,values,trap,outcome,mask,length);
        const chosen=p?.call??call;
        const actual=evaluate(chosen.target,chosen.operands,values,trap,outcome,mask,length);
        const same=x=>JSON.stringify(x)===JSON.stringify(baseline);
        assert(same(actual),"observable trace/outcome changed");
        if(!same(evaluate(chosen.target,[...operandIds].reverse(),values,trap,outcome,mask,length)))mutants.reverseOperands++;
        if(!same(evaluate(chosen.target,operandIds,values,trap,outcome,mask,length,"duplicateEvaluation")))mutants.duplicateEvaluation++;
        if(!same(evaluate("leaf",operandIds,values,trap,outcome,mask,length)))mutants.dropFrame++;
        if(!same(evaluate(chosen.target,operandIds,values,trap,outcome,mask,length,"ignoreTrap")))mutants.ignoreTrap++;
        equivalent++;cases++;
      }
    }
  }
  for(const [k,v] of Object.entries(mutants))assert(v>0,"undetected defect "+k);
  return {cases,rewritten,retained,equivalent,mutants};
}
console.log(JSON.stringify(runTraceCensus(planForwardingCall)));

// Structural descriptor extraction prototype for checked scalar IR records only.
// Trusted checker must establish complete instruction semantics, effects, linkage,
// frame policy and scalar ownership before supplying these records. Unknown metadata
// and actual production IR adapters remain outside this model's scope.
function deriveScalarForwarder(fn, functions) {
  const scalar = t => t === "i64" || t === "bool";
  const id = s => typeof s === "string" && s.length > 0;
  const dense = a => Array.isArray(a) && Array.from(a).every(x => x !== undefined);
  if (!fn || !(functions instanceof Map) || !id(fn.id) || functions.get(fn.id) !== fn ||
      fn.abi !== "atto-scalar-v1" || fn.effects !== "pure" || fn.framePolicy !== "elide" ||
      !dense(fn.params) || fn.params.length > 16 || !scalar(fn.resultType) ||
      !fn.params.every(p => p && id(p.id) && scalar(p.type)) ||
      new Set(fn.params.map(p=>p.id)).size !== fn.params.length ||
      !dense(fn.blocks) || fn.blocks.length !== 1) return null;
  const b=fn.blocks[0];
  if (!b || !dense(b.instructions) || b.instructions.length !== 1 ||
      !b.terminator || b.terminator.op !== "return") return null;
  const c=b.instructions[0];
  if (!c || c.op !== "call_direct" || !id(c.target) || c.target === fn.id ||
      !id(c.result) || fn.params.some(p=>p.id===c.result) ||
      b.terminator.value !== c.result || !dense(c.args) ||
      c.args.length !== fn.params.length || c.resultType !== fn.resultType ||
      !c.args.every((a,i)=>a===fn.params[i].id)) return null;
  const t=functions.get(c.target);
  if (!t || t.id !== c.target || t.abi !== fn.abi || t.effects !== fn.effects ||
      !dense(t.params) || t.params.length !== fn.params.length ||
      !t.params.every((p,i)=>p && id(p.id) && p.type===fn.params[i].type) ||
      new Set(t.params.map(p=>p.id)).size!==t.params.length ||
      t.resultType!==fn.resultType) return null;
  return Object.freeze({source:fn.id,target:t.id,signature:JSON.stringify([fn.abi,fn.effects,fn.params.map(p=>p.type),fn.resultType])});
}
function runScalarShapeCensus(derive) {
  const assert=(v,m)=>{if(!v)throw Error(m);};
  let cases=0, accepted=0,rejected=0;
  const base=()=>({id:"w",abi:"atto-scalar-v1",effects:"pure",framePolicy:"elide",params:[{id:"a",type:"i64"},{id:"b",type:"bool"}],resultType:"i64",blocks:[{instructions:[{op:"call_direct",target:"leaf",args:["a","b"],result:"r",resultType:"i64"}],terminator:{op:"return",value:"r"}}]});
  const target=()=>({...base(),id:"leaf",params:[{id:"x",type:"i64"},{id:"y",type:"bool"}]});
  const mutations=[
    (f,t)=>f.blocks[0].instructions[0].args.reverse(),
    (f,t)=>f.blocks[0].instructions[0].args[1]="a",
    (f,t)=>f.blocks[0].instructions[0].op="call_indirect",
    (f,t)=>f.blocks[0].terminator.value="a",
    (f,t)=>f.blocks[0].instructions.push({op:"defer"}),
    (f,t)=>f.blocks.push({instructions:[],terminator:{op:"return",value:"a"}}),
    (f,t)=>f.framePolicy="preserve",
    (f,t)=>f.effects="suspends",
    (f,t)=>t.abi="foreign",
    (f,t)=>t.params[1].type="i64",
    (f,t)=>t.resultType="bool",
    (f,t)=>f.blocks[0].instructions[0].result="a"
  ];
  const hits=Array(mutations.length).fill(0);
  for(let mask=0;mask<(1<<mutations.length);mask++){
    const f=base(),t=target();
    mutations.forEach((m,i)=>{if(mask&(1<<i))m(f,t);});
    const fs=new Map([[f.id,f],[t.id,t]]);
    const before=JSON.stringify([...fs]);
    const p=derive(f,fs);
    assert(Boolean(p)===(mask===0),"shape mismatch "+mask);
    assert(JSON.stringify([...fs])===before,"mutation");
    if(p){assert(p.target==="leaf"&&Object.isFrozen(p),"invalid descriptor");accepted++;}
    else rejected++;
    if(mask!==0&&(mask&(mask-1))===0&&!p)hits[Math.log2(mask)]++;
    cases++;
  }
  // Additional malformed shape controls not represented by independent bits.
  let controls=0;
  for(const mutate of [
    (f,t,fs)=>fs.delete("leaf"),
    (f,t)=>f.blocks[0].instructions[0].target="w",
    (f,t)=>delete f.blocks[0].instructions[0].args[1],
    (f,t)=>delete f.params[1],
    (f,t)=>f.params[1].id="a",
    (f,t)=>t.params[1].id="x",
    (f,t)=>f.blocks[0].instructions[0].resultType="bool",
    (f,t)=>f.blocks[0].terminator.op="throw",
    (f,t)=>f.blocks[0].instructions[0].args.push("a"),
    (f,t)=>f.blocks[0].instructions[0].args.pop()
  ]) {const f=base(),t=target(),fs=new Map([[f.id,f],[t.id,t]]);mutate(f,t,fs);assert(derive(f,fs)===null,"malformed shape admitted");controls++;}
  assert(hits.every(x=>x===1),"missing singleton rejection");
  return {cases,accepted,rejected,controls,singletonRejections:hits.length};
}
console.log(JSON.stringify(runScalarShapeCensus(deriveScalarForwarder)));
