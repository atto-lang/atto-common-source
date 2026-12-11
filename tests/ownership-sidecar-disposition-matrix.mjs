// Differential fixtures for the existing experimental ownership sidecar.
// Reference-only: no actual compiler MIR extraction or guest parity claim.
import {verifyOwnershipMir} from "../experiments/ir_v1/ownership-sidecar-v1.mjs";
const ids=["a","b","c"];
const op=(op,slot)=>({op,slot});
const release=loan=>({op:"release",loan});
const move=(from,to)=>({op:"move",from,to});
const borrow=(slot,loan,mode)=>({op:"borrow",slot,loan,mode});
const block=(id,ops,term)=>({id,ops,term});
const exit=(kind,returns=[])=>({op:"exit",kind,returns});
const actions=[op("read","a"),op("read","b"),move("a","c"),move("b","c"),
 op("drop","a"),op("drop","b"),release("l0"),release("l1"),{op:"suspend"}];

// Independent relational oracle for these acyclic fixtures. Owners have
// distinct identities; loans are maps from lexical ID to owner identity.
function oracle(mir){
 const blocks=new Map(mir.blocks.map(b=>[b.id,b]));
 const allocation=new Map(mir.slots.map(s=>[s.id,s.allocation]));
 function visit(id,owners,loans){
  owners=new Map(owners);loans=new Map(loans);
  const b=blocks.get(id);
  const active=x=>[...loans.values()].filter(l=>l.owner===owners.get(x));
  for(const o of b.ops){
   const r=o.slot,live=owners.has(r),held=active(r);
   switch(o.op){
    case "acquire":if(live)return false;owners.set(r,r);break;
    case "read":if(!live||held.some(l=>l.exclusive))return false;break;
    case "borrow":
     if(!live||loans.has(o.loan)||held.some(l=>l.exclusive||o.mode==="write"))return false;
     loans.set(o.loan,{owner:owners.get(r),exclusive:o.mode==="write"});break;
    case "release":if(!loans.delete(o.loan))return false;break;
    case "move":
     if(!owners.has(o.from)||active(o.from).length||owners.has(o.to))return false;
     owners.set(o.to,owners.get(o.from));owners.delete(o.from);break;
    case "drop":case "drop_if_owned":
     if((o.op==="drop"&&!live)||held.length)return false;owners.delete(r);break;
    case "suspend":
     if(loans.size||[...owners.keys()].some(x=>allocation.get(x)==="A1"))return false;break;
    default:throw Error("unsupported fixture op");
   }
  }
  const t=b.term;
  if(t.op==="branch")return visit(t.yes,owners,loans)&&visit(t.no,owners,loans);
  if(t.op!=="exit")throw Error("unsupported fixture terminator");
  if(loans.size||owners.size!==t.returns.length)return false;
  return t.returns.every(x=>owners.has(x)&&allocation.get(x)!=="A1");
 }
 return visit(mir.entry,new Map(),new Map());
}
function fixture(allocation,target,m0,m1,a,b,kind,cleanup){
 const prefix=[op("acquire","a"),op("acquire","b"),borrow("a","l0",m0),borrow(target,"l1",m1)];
 const seq=[a,b];
 const released=new Set(seq.filter(o=>o.op==="release").map(o=>o.loan));
 const suffix=["l0","l1"].filter(l=>!released.has(l)&&!(cleanup==="skip-loan"&&l==="l0")).map(release);
 const returning=kind==="return"&&cleanup==="return-c";
 const drops=ids.filter(x=>!(x==="c"&&(cleanup==="skip-c"||returning))).map(x=>op("drop_if_owned",x));
 return {version:"atto-ownership-sidecar-v1-experimental",profile:"strict-owned-subset",entry:"entry",
  slots:ids.map(id=>({id,type:"Buffer",allocation})),
  blocks:[
   block("entry",prefix,{op:"branch",yes:"tested",no:"other"}),
   block("tested",[...seq,...suffix,...drops],exit(kind,returning?["c"]:[])),
   block("other",[release("l0"),release("l1"),...ids.map(x=>op("drop_if_owned",x))],exit("cancel"))
  ]};
}
function run(){
 let cases=0,accepted=0,rejected=0;const diagnostics={};
 for(const allocation of ["A1","A2","A3"])for(const target of ["a","b"])
 for(const m0 of ["read","write"])for(const m1 of ["read","write"])
 for(const a of actions)for(const b of actions)
 for(const kind of ["return","raise","cancel"])
 for(const cleanup of kind==="return"?["complete","skip-loan","skip-c","return-c"]:["complete","skip-loan","skip-c"]){
  const m=fixture(allocation,target,m0,m1,a,b,kind,cleanup),want=oracle(m);
  let got=true,diag;
  try{verifyOwnershipMir(m)}catch(e){got=false;diag=e.message.split(" ")[0]}
  if(got!==want)throw Error("oracle mismatch "+JSON.stringify({m,want,diag}));
  cases++;if(got)accepted++;else{rejected++;diagnostics[diag]=(diagnostics[diag]||0)+1}
 }
 // Explicit valid suspend after both loans are ended and owned resources
 // are either non-stack or destroyed. Include a stack-safe control.
 let controls=0;
 for(const allocation of ["A1","A2","A3"]){
  const m=fixture(allocation,"b","read","read",release("l0"),release("l1"),"return","complete");
  const tested=m.blocks[1];
  tested.ops.splice(allocation==="A1"?tested.ops.length:2,0,{op:"suspend"});
  if(!oracle(m))throw Error("invalid positive fixture");
  verifyOwnershipMir(m);controls++;
 }
 if(!accepted||!rejected||!diagnostics.E_SUSPEND||!diagnostics.E_ALIAS||!diagnostics.E_LIVE_LOAN)throw Error("insufficient negative coverage");
 console.log(JSON.stringify({cases,accepted,rejected,diagnostics,controls,evidence:"REFERENCE_ONLY"}));
}
run();
