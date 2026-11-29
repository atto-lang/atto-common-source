// Independent source validity checker; never certifies allocations or guest execution.
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
function verifyScalarPlaceTrace(t){
 const fail=(c,w)=>{throw Error(c+" "+w)};
 const exact=(o,k)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.prototype.hasOwnProperty.call(o,x));
 const uint=(s,zero=false)=>typeof s==="string"&&/^(0|[1-9][0-9]{0,19})$/.test(s)&&BigInt(s)<=18446744073709551615n&&(zero||s!=="0");
 const place=x=>typeof x==="string"&&x.length<=128&&/^[A-Za-z_][A-Za-z_0-9]*(\.[A-Za-z_][A-Za-z_0-9]*)*$/.test(x);
 if(!exact(t,["version","evidence","unit","routine","places","steps"])||t.version!=="atto-scalar-place-trace-v1-experimental"||t.evidence!=="SOURCE_VALIDITY_ONLY")fail("E_ENVELOPE","trace");
 if(!uint(t.unit)||!uint(t.routine))fail("E_ID","trace");
 if(!Array.isArray(t.places)||!t.places.length||t.places.length>192||!Array.isArray(t.steps)||!t.steps.length||t.steps.length>512)fail("E_BOUND","trace");
 const state=new Map(),writes=new Set(),nodes=new Map(),nodeOwners=new Map();
 for(const x of t.places){if(!place(x)||state.has(x))fail("E_PLACE",String(x));state.set(x,"uninitialized");}
 for(const x of state.keys()){const parts=x.split(".");for(let i=1;i<parts.length;i++)if(state.has(parts.slice(0,i).join(".")))fail("E_OVERLAP",x);}
 let phase=-1,ordinal=-1;
 for(const [i,s] of t.steps.entries()){
  if(!exact(s,["op","place","phase","ordinal","offset","node","write"])||!state.has(s.place))fail("E_STEP",i);
  const q=["local","statement","result"].indexOf(s.phase);
  if(q<phase||q<0||!Number.isSafeInteger(s.ordinal)||s.ordinal<0||!Number.isSafeInteger(s.offset)||s.offset<0||(q===phase&&s.ordinal<ordinal)||(q===2&&s.ordinal!==0))fail("E_ORDER",i);
  if(!uint(s.node,true)||(q===1)===(s.node==="0"))fail("E_NODE",i);
  if(q===1){if(nodes.has(s.ordinal)&&nodes.get(s.ordinal)!==s.node||nodeOwners.has(s.node)&&nodeOwners.get(s.node)!==s.ordinal)fail("E_NODE",i);nodes.set(s.ordinal,s.node);nodeOwners.set(s.node,s.ordinal);}
  phase=q;ordinal=s.ordinal;
  if(s.op==="reinitialize"){if(q!==1||!uint(s.write)||writes.has(s.write))fail("E_WRITE_ID",i);writes.add(s.write);}
  else if(s.write!==null)fail("E_WRITE_ID",i);
  const old=state.get(s.place);
  switch(s.op){
   case "initialize":if(q!==0||old!=="uninitialized")fail("E_INIT",i);state.set(s.place,"owned");break;
   case "read":case "write_owned":if(old!=="owned"||(s.op==="write_owned"&&q!==1))fail("E_NOT_OWNED",i);break;
   case "move_out":if(old!=="owned")fail("E_NOT_OWNED",i);state.set(s.place,"moved");break;
   case "reinitialize":if(old!=="moved")fail("E_REINIT",i);state.set(s.place,"owned");break;
   default:fail("E_OPCODE",i);
  }
 }
 if([...state.values()].some(x=>x==="uninitialized"))fail("E_INIT","uninitialized place");
 return {evidence:"SOURCE_VALIDITY_ONLY",steps:t.steps.length,places:t.places.length,reinitializations:writes.size,final:Object.fromEntries(state)};
}
function selfTest(){
 const step=(op,place,phase,ordinal,node="0",write=null)=>({op,place,phase,ordinal,offset:0,node,write});
 const t={version:"atto-scalar-place-trace-v1-experimental",evidence:"SOURCE_VALIDITY_ONLY",unit:"1",routine:"2",places:["former","pair.left","pair.right"],steps:[step("initialize","pair.left","local",0),step("initialize","pair.right","local",0),step("move_out","pair.left","local",1),step("initialize","former","local",1),step("read","former","statement",0,"3"),step("reinitialize","pair.left","statement",0,"3","4"),step("read","pair.left","result",0),step("read","pair.right","result",0)]};
 const result=verifyScalarPlaceTrace(t);if(result.reinitializations!==1||result.steps!==8)throw Error("baseline");
 const edits=[
 [x=>x.evidence="GUEST_VERIFIED","E_ENVELOPE"],
 [x=>x.unit="18446744073709551616","E_ID"],
 [x=>x.places.push("pair"),"E_OVERLAP"],
 [x=>x.places.push("pair.left"),"E_PLACE"],
 [x=>x.steps.splice(5,1),"E_NOT_OWNED"],
 [x=>x.steps[5].write="0","E_WRITE_ID"],
 [x=>x.steps[5].node="9","E_NODE"],
 [x=>x.steps[3].ordinal=0,"E_ORDER"],
 [x=>x.steps[2].op="drop","E_OPCODE"],
 [x=>x.steps[5].op="write_owned","E_WRITE_ID"],
 [x=>x.steps[5].place="pair.right","E_REINIT"],
 [x=>x.steps[5].extra=true,"E_STEP"],
 [x=>x.steps[0].op="read","E_NOT_OWNED"],
 [x=>x.places.push("unused"),"E_INIT"],
 [x=>x.steps[5].phase="local","E_ORDER"]
 ];
 for(const [edit,code] of edits){const v=JSON.parse(JSON.stringify(t));edit(v);let got;try{verifyScalarPlaceTrace(v)}catch(e){got=e.message.split(" ")[0]}if(got!==code)throw Error("expected "+code+" got "+got);}
 return {result,negative:edits.length};
}
export {verifyScalarPlaceTrace};
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){ const p=process.argv[2]; if(p){const bytes=readFileSync(p);if(bytes.length>262144)throw Error('trace too large');console.log(JSON.stringify(verifyScalarPlaceTrace(JSON.parse(bytes.toString('utf8')))));}else console.log(JSON.stringify(selfTest()));}
