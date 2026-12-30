// HOST_ONLY bounded close/handler finish/settlement/retirement history.
// Initially one live handler and one completed physical operation awaiting callback;
// cancellation was requested before run, and did not refund debt.
// No weak-memory, arbitrary history, production scheduler, or OS proof.
import {readFileSync} from "node:fs";
function checkHistory(ops,snapshot){
 const names=["close","finish","settle","retire"];
 if(!Array.isArray(ops)||ops.length!==4)throw Error("four operations");
 const by=new Map(),ticks=new Set();
 for(const o of ops){
  if(!o||!names.includes(o.op)||by.has(o.op)||typeof o.ok!=="boolean"||!Number.isSafeInteger(o.call)||!Number.isSafeInteger(o.return)||o.call<0||o.call>=o.return||ticks.has(o.call)||ticks.has(o.return))throw Error("invalid operation");
  by.set(o.op,o);ticks.add(o.call);ticks.add(o.return);
 }
 function visit(order,left,closed,handler,work,released,retired){
  if(!left.length){
   if(snapshot&&(snapshot.closed!==closed||snapshot.handlers!==Number(handler)||snapshot.work!==Number(work)||snapshot.ioBytes!==8*Number(work)||snapshot.storageBytes!==(released?0:8)||snapshot.retired!==retired))return null;
   return order;
  }
  for(const op of left){
   const o=by.get(op);
   if(left.some(n=>n!==op&&by.get(n).return<o.call))continue;
   let c=closed,h=handler,w=work,r=released,t=retired,ok=true;
   if(op==="close")c=true;
   else if(op==="finish")h=false;
   else if(op==="settle")w=false;
   else {if(c&&!w)r=true;ok=c&&!w&&!h;if(ok)t=true;}
   if(ok!==o.ok)continue;
   const found=visit([...order,op],left.filter(n=>n!==op),c,h,w,r,t);
   if(found)return found;
  }return null;
 }
 return visit([],names,false,true,true,false,false);
}
function selfTest(){
 const names=["close","finish","settle","retire"];
 const perm=a=>a.length?a.flatMap((x,i)=>perm(a.filter((_,j)=>i!==j)).map(p=>[x,...p])):[[]];
 let cases=0,legal=0,illegal=0;
 for(const ends of perm([0,1,2,3,4,5,6,7])){
  const calls=names.map((op,i)=>({op,call:ends.indexOf(2*i),return:ends.indexOf(2*i+1)}));
  if(calls.some(x=>x.call>x.return))continue;
  for(let mask=0;mask<16;mask++){
   const ops=calls.map((o,i)=>({...o,ok:!!(mask&(1<<i))}));
   // Independent precedence criterion: true retirement must be after
   // all three debt-removing events; false must precede at least one.
   const edges=ops.flatMap(a=>ops.filter(b=>a.return<b.call).map(b=>[a.op,b.op]));
   function dag(extra){
    const es=[...edges,...extra],todo=new Set(names);
    while(todo.size){const next=[...todo].find(n=>!es.some(([a,b])=>b===n&&todo.has(a)));if(!next)return false;todo.delete(next);}
    return true;
   }
   const expected=ops.slice(0,3).every(o=>o.ok)&&(ops[3].ok?dag(names.slice(0,3).map(n=>[n,"retire"])):names.slice(0,3).some(n=>dag([["retire",n]])));
   const witness=checkHistory(ops);
   if(Boolean(witness)!==expected)throw Error("reference disagreement");
   if(expected){
    const before=n=>witness.indexOf(n)<witness.indexOf("retire");
    if(ops[3].ok!==names.slice(0,3).every(before))throw Error("witness");
    if(edges.some(([a,b])=>witness.indexOf(a)>=witness.indexOf(b)))throw Error("real time");
    legal++;
   }else illegal++;
   cases++;
  }
 }
 const op=names.map((op,i)=>({op,call:2*i,return:2*i+1,ok:true}));
 const final={closed:true,handlers:0,work:0,ioBytes:0,storageBytes:0,retired:true};
 if(!checkHistory(op,final))throw Error("positive snapshot");
 for(const [key,value] of Object.entries({closed:false,handlers:1,work:1,ioBytes:8,storageBytes:8,retired:false})){
  if(checkHistory(op,{...final,[key]:value}))throw Error("snapshot negative control "+key);
 }
 return {cases,legal,illegal,controls:7};
}
if(process.argv.length!==3)throw Error("usage: node registry-settlement-history-v1.mjs --self-test|history.jsonl");
if(process.argv[2]==="--self-test"){const r=selfTest();if(JSON.stringify(r)!=="{\"cases\":40320,\"legal\":4104,\"illegal\":36216,\"controls\":7}")throw Error("coverage");console.log(JSON.stringify(r));}
else {const rows=readFileSync(process.argv[2],"utf8").trim().split("\n").map(JSON.parse);let retired=0;for(const row of rows){if(!row.snapshot||!checkHistory(row.ops,row.snapshot))throw Error("nonlinearizable "+JSON.stringify(row));if(row.snapshot.retired)retired++;}if(rows.length!==152)throw Error("history count");console.log(JSON.stringify({observed:rows.length,legal:rows.length,retired}));}
