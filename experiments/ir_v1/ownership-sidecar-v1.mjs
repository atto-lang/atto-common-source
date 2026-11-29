// Experimental ownership-effect sidecar for one routine; NOT a source or guest proof.
// Run this file directly for self-tests. Input objects must already be decoded plain JSON.
import {pathToFileURL} from "node:url";
function verifyOwnershipMir(mir) {
  const die=(code,where)=>{throw new Error(code+" "+where);};
  const name=x=>typeof x==="string"&&/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(x);
  const shape=(x,keys,w)=>{
    if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(x,k)))die("E_SHAPE",w);
  };
  const bounded=(x,min,max,w)=>{if(!Array.isArray(x)||x.length<min||x.length>max)die("E_BOUND",w);};
  shape(mir,["version","profile","entry","slots","blocks"],"module");
  if(mir.version!=="atto-ownership-sidecar-v1-experimental"||mir.profile!=="strict-owned-subset")die("E_PROFILE","module");
  bounded(mir.slots,1,16,"slots");bounded(mir.blocks,1,64,"blocks");
  const slots=new Map(),blocks=new Map(),loanSites=new Map();
  for(const [i,s] of mir.slots.entries()){
    shape(s,["id","type","allocation"],"slot");
    if(!name(s.id)||!name(s.type)||slots.has(s.id))die("E_SLOT","slot");
    if(!["A1","A2","A3"].includes(s.allocation))die("E_ALLOCATION",s.id);
    slots.set(s.id,{...s,i});
  }
  for(const b of mir.blocks){
    shape(b,["id","ops","term"],"block");
    if(!name(b.id)||blocks.has(b.id))die("E_BLOCK","block");
    bounded(b.ops,0,64,b.id);blocks.set(b.id,b);
  }
  if(!blocks.has(mir.entry))die("E_EDGE","entry");
  const opShapes={acquire:["op","slot"],read:["op","slot"],move:["op","from","to"],borrow:["op","slot","loan","mode"],release:["op","loan"],drop:["op","slot"],drop_if_owned:["op","slot"],suspend:["op"]};
  for(const b of blocks.values()){
    for(const [i,o] of b.ops.entries()){
      const w=b.id+":"+i;
      if(!o||!Object.prototype.hasOwnProperty.call(opShapes,o.op))die("E_OPCODE",w);
      shape(o,opShapes[o.op],w);
      for(const k of ["slot","from","to"])if(k in o&&!slots.has(o[k]))die("E_SLOT",w);
      if(o.op==="borrow"){
        if(!name(o.loan)||loanSites.has(o.loan)||!["read","write"].includes(o.mode))die("E_LOAN_SITE",w);
        loanSites.set(o.loan,{slot:o.slot,mode:o.mode});
      }
      if(o.op==="move"&&(o.from===o.to||slots.get(o.from).type!==slots.get(o.to).type||slots.get(o.from).allocation!==slots.get(o.to).allocation))die("E_MOVE_TYPE",w);
    }
    const t=b.term;
    if(!t||!["jump","branch","exit"].includes(t.op))die("E_TERM",b.id);
    shape(t,t.op==="jump"?["op","target"]:t.op==="branch"?["op","yes","no"]:["op","kind","returns"],b.id);
    if(t.op==="exit"){
      bounded(t.returns,0,16,b.id);
      if(!["return","raise","cancel"].includes(t.kind)||new Set(t.returns).size!==t.returns.length||t.returns.some(x=>!slots.has(x))||(t.kind!=="return"&&t.returns.length))die("E_RETURN",b.id);
    }else for(const dst of t.op==="jump"?[t.target]:[t.yes,t.no])if(!blocks.has(dst))die("E_EDGE",b.id);
  }
  for(const b of blocks.values())for(const o of b.ops)if(o.op==="release"&&!loanSites.has(o.loan))die("E_LOAN_SITE",b.id);
  const initial={live:0,loans:[]},seen=new Set(),q=[],reachable=new Set(),exits=new Set();
  const budget=4096, predecessors=new Map(),exitStates=new Set();
  function enqueue(id,s){
    const k=JSON.stringify([id,s.live,s.loans]);
    if(seen.has(k))return k;
    if(seen.size>=budget)die("E_STATE_BUDGET",id);
    seen.add(k);q.push({id,s,k});return k;
  }
  enqueue(mir.entry,initial);
  let transitions=0,maxLive=0;
  for(let j=0;j<q.length;j++){
    const {id,s:incoming,k}=q[j],b=blocks.get(id),s={live:incoming.live,loans:[...incoming.loans]};
    reachable.add(id);
    const bit=x=>1<<slots.get(x).i;
    const isLive=x=>Boolean(s.live&bit(x));
    const loans=x=>s.loans.filter(l=>loanSites.get(l).slot===x);
    const live=(x,w)=>{if(!isLive(x))die("E_NOT_OWNED",w);};
    const free=(x,w)=>{if(loans(x).length)die("E_LIVE_LOAN",w);};
    for(const [i,o] of b.ops.entries()){
      const w=id+":"+i;
      switch(o.op){
        case "acquire":if(isLive(o.slot))die("E_OVERWRITE",w);s.live|=bit(o.slot);break;
        case "read":live(o.slot,w);if(loans(o.slot).some(l=>loanSites.get(l).mode==="write"))die("E_EXCLUSIVE",w);break;
        case "move":live(o.from,w);free(o.from,w);if(isLive(o.to))die("E_OVERWRITE",w);s.live=(s.live&~bit(o.from))|bit(o.to);break;
        case "borrow":live(o.slot,w);if(s.loans.includes(o.loan)||loans(o.slot).some(l=>loanSites.get(l).mode==="write"||o.mode==="write"))die("E_ALIAS",w);s.loans.push(o.loan);s.loans.sort();break;
        case "release":if(!s.loans.includes(o.loan))die("E_LOAN_RELEASE",w);s.loans=s.loans.filter(l=>l!==o.loan);break;
        case "drop":live(o.slot,w);free(o.slot,w);s.live&=~bit(o.slot);break;
        case "drop_if_owned":free(o.slot,w);s.live&=~bit(o.slot);break;
        case "suspend":if(s.loans.length||[...slots.values()].some(x=>x.allocation==="A1"&&isLive(x.id)))die("E_SUSPEND",w);break;
      }
      maxLive=Math.max(maxLive,[...slots.keys()].filter(isLive).length);
    }
    const t=b.term;
    if(t.op==="exit"){
      if(s.loans.length)die("E_EXIT_LOAN",id);
      let returned=0;
      for(const x of t.returns){live(x,id);if(slots.get(x).allocation==="A1")die("E_STACK_ESCAPE",id);returned|=bit(x);}
      if(s.live!==returned)die("E_EXIT_OWNER",id);
      exits.add(id);exitStates.add(k);
    }else for(const dst of t.op==="jump"?[t.target]:[t.yes,t.no]){transitions++;const next=enqueue(dst,{live:s.live,loans:[...s.loans]});if(!predecessors.has(next))predecessors.set(next,new Set());predecessors.get(next).add(k);}
  }
  if(reachable.size!==blocks.size)die("E_UNREACHABLE","module");
  if(!exits.size)die("E_NO_EXIT","module");
  const drain=[...exitStates];
  for(let i=0;i<drain.length;i++)for(const prev of predecessors.get(drain[i])??[])if(!exitStates.has(prev)){exitStates.add(prev);drain.push(prev);}
  if(exitStates.size!==seen.size)die("E_NO_EXIT_PATH","state graph");
  return {profile:mir.profile,states:seen.size,transitions,reachableBlocks:reachable.size,exitBlocks:exits.size,maxLiveSlots:maxLive,evidence:"REFERENCE_ONLY"};
}
function runTests(){
 const op=(op,slot)=>({op,slot}),jump=target=>({op:"jump",target}),branch=(yes,no)=>({op:"branch",yes,no}),exit=(kind="return",returns=[])=>({op:"exit",kind,returns}),b=(id,ops,term)=>({id,ops,term});
 const base={version:"atto-ownership-sidecar-v1-experimental",profile:"strict-owned-subset",entry:"entry",slots:[{id:"a",type:"Buffer",allocation:"A2"},{id:"b",type:"Buffer",allocation:"A2"}],blocks:[b("entry",[op("acquire","a")],branch("move","keep")),b("move",[{op:"move",from:"a",to:"b"}],jump("join")),b("keep",[],jump("join")),b("join",[op("drop_if_owned","a"),op("drop_if_owned","b")],exit())]};
 const clone=x=>JSON.parse(JSON.stringify(x));
 const valid=[base,{...clone(base),blocks:[b("entry",[],jump("loop")),b("loop",[op("acquire","a"),op("drop","a")],branch("loop","done")),b("done",[],exit())]},{...clone(base),blocks:[b("entry",[op("acquire","a"),{op:"borrow",slot:"a",loan:"l",mode:"read"},{op:"release",loan:"l"},{op:"suspend"}],exit("return",["a"]))]}];
 const checks=valid.map(verifyOwnershipMir);
 const negative=[
 ["unconditional drop at ambiguous join",m=>m.blocks[3].ops[0].op="drop","E_NOT_OWNED"],
 ["missing cleanup",m=>m.blocks[3].ops.pop(),"E_EXIT_OWNER"],
 ["read moved owner",m=>m.blocks[1].ops.push(op("read","a")),"E_NOT_OWNED"],
 ["overwriting live destination",m=>m.blocks[1].ops.unshift(op("acquire","b")),"E_OVERWRITE"],
 ["different nominal types",m=>m.slots[1].type="Other","E_MOVE_TYPE"],
 ["mandatory tracing allocation",m=>m.slots[0].allocation="A5","E_ALLOCATION"],
 ["unsupported shared allocation",m=>m.slots[0].allocation="A4","E_ALLOCATION"],
 ["unknown instruction",m=>m.blocks[0].ops.push({op:"unknown"}),"E_OPCODE"],
 ["extra evidence claim",m=>m.guestPassed=true,"E_SHAPE"],
 ["bad edge",m=>m.blocks[0].term.no="missing","E_EDGE"],
 ["live borrow move",m=>m.blocks[1].ops.unshift({op:"borrow",slot:"a",loan:"l",mode:"read"}),"E_LIVE_LOAN"],
 ["live borrow suspension",m=>m.blocks[0].ops.push({op:"borrow",slot:"a",loan:"l",mode:"read"},{op:"suspend"}),"E_SUSPEND"],
 ["two lexical sites same loan",m=>{m.blocks[0].ops.push({op:"borrow",slot:"a",loan:"l",mode:"read"});m.blocks[1].ops.push({op:"borrow",slot:"b",loan:"l",mode:"read"})},"E_LOAN_SITE"],
 ["stack owner suspension",m=>{m.slots.forEach(x=>x.allocation="A1");m.blocks[0].ops.push({op:"suspend"})},"E_SUSPEND"],
 ["stack return escape",m=>{m.slots.forEach(x=>x.allocation="A1");m.blocks=[b("entry",[op("acquire","a")],exit("return",["a"]))]},"E_STACK_ESCAPE"],
 ["cancel transfers owner",m=>m.blocks[3].term=exit("cancel",["a"]),"E_RETURN"],
 ["unreachable block",m=>m.blocks.push(b("dead",[],exit())),"E_UNREACHABLE"],
 ["exclusive read",m=>m.blocks[0].ops.push({op:"borrow",slot:"a",loan:"l",mode:"write"},op("read","a")),"E_EXCLUSIVE"],
 ["closed nonterminal loop",m=>m.blocks[1].term=jump("move"),"E_NOT_OWNED"],
 ["trapped control state",m=>m.blocks[1].term=jump("trap"),"E_EDGE"],
 ["closed component",m=>{m.blocks[1].term=jump("trap");m.blocks.push(b("trap",[],jump("trap")))},"E_NO_EXIT_PATH"],
 ["wrong release identity",m=>m.blocks[0].ops.push({op:"release",loan:"absent"}),"E_LOAN_SITE"],
 ["extra operation field",m=>m.blocks[0].ops[0].ignored=true,"E_SHAPE"]
 ];
 for(const [label,edit,expected] of negative){
   const m=clone(base);edit(m);let actual;
   try{verifyOwnershipMir(m);}catch(e){actual=e.message.split(" ")[0];}
   if(actual!==expected)throw Error(label+": "+actual+" != "+expected);
 }
 // Each independent acquisition doubles the incoming state set.
 const big=clone(base);big.slots=Array.from({length:13},(_,i)=>({id:"s"+i,type:"Buffer",allocation:"A2"}));big.blocks=[];
 for(let i=0;i<13;i++){
  const next=i===12?"done":"choice"+(i+1);
  big.blocks.push(b("choice"+i,[],branch("yes"+i,"no"+i)),b("yes"+i,[op("acquire","s"+i)],jump(next)),b("no"+i,[],jump(next)));
 }
 big.entry="choice0";big.blocks.push(b("done",big.slots.map(s=>op("drop_if_owned",s.id)),exit()));
 let budgetError;try{verifyOwnershipMir(big);}catch(e){budgetError=e.message.split(" ")[0];}
 if(budgetError!=="E_STATE_BUDGET")throw Error("budget not enforced: "+budgetError);
 // Independent truth-table oracle: all 16 subsets of four acquisitions
 // reach one join. Every conditional drop must consume exactly its slot.
 const matrix=clone(base);
 matrix.slots=Array.from({length:4},(_,i)=>({id:"s"+i,type:"Buffer",allocation:"A2"}));
 matrix.entry="choose0";matrix.blocks=[];
 for(let i=0;i<4;i++){
  const next=i===3?"join":"choose"+(i+1);
  matrix.blocks.push(b("choose"+i,[],branch("take"+i,"skip"+i)),
    b("take"+i,[op("acquire","s"+i)],jump(next)),b("skip"+i,[],jump(next)));
 }
 matrix.blocks.push(b("join",matrix.slots.map(s=>op("drop_if_owned",s.id)),exit()));
 const matrixResult=verifyOwnershipMir(matrix);
 // choose levels: 1+2+4+8; branch blocks: twice each; join: 16.
 if(matrixResult.states!==61||matrixResult.maxLiveSlots!==4)throw Error("truth-table state coverage");
 let differential=0;
 // Each of 16 cleanup subsets must be accepted iff it covers all 16
 // feasible incoming live sets. This oracle does not call the verifier.
 for(let mask=0;mask<16;mask++){
  const candidate=clone(matrix);candidate.blocks.at(-1).ops=matrix.slots.filter((s,i)=>mask&(1<<i)).map(s=>op("drop_if_owned",s.id));
  let expected=true;for(let owned=0;owned<16;owned++)if(owned&~mask)expected=false;
  let actual=true;try{verifyOwnershipMir(candidate);}catch(e){if(!e.message.startsWith("E_EXIT_OWNER "))throw e;actual=false;}
  if(actual!==expected)throw Error("cleanup truth table mismatch: "+mask);
  differential++;
 }
 return {valid:checks,negative:negative.length+1,matrix:matrixResult,differential};
}
export {verifyOwnershipMir,runTests};
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(runTests(),null,2));
