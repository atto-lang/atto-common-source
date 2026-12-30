// MODEL_ONLY. Three registered-pool slots, one physical operation per slot,
// one shared handler, serialized abstract transitions. No runtime refinement,
// arbitrary-size, memory-model, recovery, fairness, or time-bound proof.
// The constructive drain witness assumes successful settlement, not failure.
function explore(mutant=""){
  const initial={closed:false,retired:false,handler:false,pools:[0,0,0],debt:0};
  // 0 absent, 1 registered idle, 2 I/O, 3 cancel requested,
  // 4 callback, 5 settled, 6 released, 7 quarantined.
  const active=p=>p===2||p===3||p===4;
  const ops=[["begin",-1],["finish",-1],["close",-1],["retire",-1],...Array.from({length:3},(_,i)=>["register","launch","cancel","complete","settle","quarantine","release"].map(op=>[op,i])).flat()];
  function step(s,[op,i]){
    const t={...s,pools:[...s.pools]},p=s.pools[i];
    switch(op){
      case "begin":if(s.closed||s.handler)return null;t.handler=true;break;
      case "finish":if(!s.handler)return null;t.handler=false;break;
      case "close":if(s.closed)return null;t.closed=true;break;
      case "register":if((s.closed&&mutant!=="lateRegister")||p!==0)return null;t.pools[i]=1;break;
      case "launch":if(s.closed||!s.handler||p!==1)return null;t.pools[i]=2;t.debt++;break;
      case "cancel":if(p!==2)return null;t.pools[i]=3;if(mutant==="cancelRefund")t.debt--;break;
      case "complete":if(p!==2&&p!==3)return null;t.pools[i]=4;break;
      case "settle":case "quarantine":if(p!==4)return null;t.pools[i]=op==="settle"?5:7;t.debt--;break;
      case "release":if(!s.closed||!(p===1||p===5||(mutant==="quarantineRelease"&&p===7)||(mutant==="activeRelease"&&active(p))))return null;t.pools[i]=6;break;
      case "retire":if(!s.closed||s.retired||(s.handler&&mutant!=="ignoreHandler")||s.debt!==0||!(mutant==="onePool"?s.pools.some(x=>x===6):s.pools.every(x=>x===0||x===6)))return null;t.retired=true;break;
      default:throw Error("bad operation");
    }return t;
  }
  function bad(s,t,[op,i]){
    if(t.debt!==t.pools.filter(active).length)return "physical debt conservation";
    if(t.retired&&(!t.closed||t.handler||t.debt!==0||t.pools.some(p=>p!==0&&p!==6)))return "retirement without all registered storage and handler drainage";
    if(s.closed&&op==="register")return "late registration";
    if(s.pools.some((p,j)=>p===7&&t.pools[j]!==7))return "quarantine lost";
    if(i>=0&&s.pools.some((p,j)=>j!==i&&t.pools[j]!==p))return "peer mutation";
    if(s.retired&&!t.retired)return "retirement reversed";
    return "";
  }
  const key=s=>JSON.stringify(s),seen=new Set([key(initial)]),q=[{s:initial,trace:[]}];
  let accepted=0,denied=0,drainable=0,quarantined=0,maxDrain=0;
  for(let k=0;k<q.length;k++){
    const {s,trace}=q[k];
    if(s.pools.includes(7)){quarantined++;}else if(!mutant){
      let t=s,n=0;const apply=(op,i=-1)=>{const z=step(t,[op,i]);if(!z||bad(t,z,[op,i]))throw Error("invalid constructive drain");t=z;n++;};
      if(!t.closed)apply("close");
      for(let i=0;i<3;i++){if(t.pools[i]===2||t.pools[i]===3)apply("complete",i);if(t.pools[i]===4)apply("settle",i);if(t.pools[i]===1||t.pools[i]===5)apply("release",i);}
      if(t.handler)apply("finish");
      if(!t.retired)apply("retire");
      if(!t.retired)throw Error("drain witness missing");
      drainable++;maxDrain=Math.max(maxDrain,n);
    }
    for(const op of ops){const t=step(s,op);if(!t){denied++;continue;}accepted++;const why=bad(s,t,op);if(why)return {why,trace:[...trace,op]};const id=key(t);if(!seen.has(id)){seen.add(id);q.push({s:t,trace:[...trace,op]})}}
  }
  return {states:q.length,accepted,denied,drainable,quarantined,maxDrain};
}
const baseline=explore();
const mutations={};
for(const m of ["lateRegister","cancelRefund","quarantineRelease","activeRelease","ignoreHandler","onePool"]){const x=explore(m);if(!x.why)throw Error("undetected "+m);mutations[m]=x;}
if(JSON.stringify(baseline)!=="{\"states\":1718,\"accepted\":6491,\"denied\":36459,\"drainable\":1126,\"quarantined\":592,\"maxDrain\":12}")throw Error("coverage changed");
console.log(JSON.stringify({baseline,mutations}));
