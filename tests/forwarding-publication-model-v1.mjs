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
