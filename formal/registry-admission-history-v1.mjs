// MODEL_ONLY: four operations on an initially open registry, one empty initial
// pool slot, no settlement until all operations return. Also checks real host traces.
import {readFileSync} from "node:fs";
function checkHistory(ops, snapshot){
  const names=["register","launch0","launch1","close"];
  if(!Array.isArray(ops)||ops.length!==4)throw Error("four operations required");
  const by=new Map(),ticks=new Set();
  for(const o of ops){
    if(!o||!names.includes(o.op)||by.has(o.op)||typeof o.ok!=="boolean"||
      !Number.isSafeInteger(o.call)||!Number.isSafeInteger(o.return)||o.call<0||o.return<=o.call||ticks.has(o.call)||ticks.has(o.return))throw Error("invalid operation");
    by.set(o.op,o);ticks.add(o.call);ticks.add(o.return);
  }
  if(snapshot){
    if(snapshot.closed!==by.get("close").ok||snapshot.registered!==1+Number(by.get("register").ok)||
       snapshot.active!==Number(by.get("launch0").ok)+Number(by.get("launch1").ok)||
       snapshot.bytes!==8*snapshot.active)return null;
  }
  function search(order,remaining,closed,registered,active){
    if(!remaining.length)return order;
    for(const name of remaining){
      const o=by.get(name);
      if(remaining.some(n=>n!==name&&by.get(n).return<o.call))continue;
      let c=closed,r=registered,a=active,ok=false;
      if(name==="close"){ok=!c;c=true}
      else if(name==="register"){ok=!c&&!r;if(ok)r=true}
      else {ok=!c&&!a;if(ok)a=true}
      if(ok!==o.ok)continue;
      const found=search([...order,name],remaining.filter(n=>n!==name),c,r,a);
      if(found)return found;
    }return null;
  }
  return search([],names,false,false,false);
}
function selfTest(){
  const names=["register","launch0","launch1","close"];
  const perms=a=>a.length?a.flatMap((x,i)=>perms(a.filter((_,j)=>i!==j)).map(p=>[x,...p])):[[]];
  let cases=0,legal=0,illegal=0;
  for(const ends of perms([0,1,2,3,4,5,6,7])){
    const calls=names.map((op,i)=>({op,call:ends.indexOf(2*i),return:ends.indexOf(2*i+1)}));
    if(calls.some(o=>o.call>o.return))continue;
    for(let mask=0;mask<16;mask++){
      const ops=calls.map((o,i)=>({...o,ok:!!(mask&(1<<i))}));
      // Independent oracle: real-time and outcome-implied precedence constraints
      // must form a DAG. With one initial empty slot, at most one launch succeeds.
      const accepted=ops.filter(o=>o.op.startsWith("launch")&&o.ok);
      let expected=ops[3].ok&&accepted.length<=1;
      const edges=ops.flatMap(a=>ops.filter(b=>a.return<b.call).map(b=>[a.op,b.op]));
      edges.push(ops[0].ok?["register","close"]:["close","register"]);
      for(const o of ops.slice(1,3)){
        if(o.ok)edges.push([o.op,"close"]);
        else edges.push(accepted.length?[accepted[0].op,o.op]:["close",o.op]);
      }
      if(expected){
        const todo=new Set(names);
        while(todo.size){const next=[...todo].find(n=>!edges.some(([a,b])=>b===n&&todo.has(a)));if(!next){expected=false;break}todo.delete(next)}
      }
      const witness=checkHistory(ops);
      if(Boolean(witness)!==expected)throw Error("independent oracle mismatch");
      if(expected){if(edges.some(([a,b])=>witness.indexOf(a)>=witness.indexOf(b)))throw Error("bad witness");legal++}else illegal++;
      cases++;
    }
  }
  return {cases,legal,illegal};
}
if(process.argv.length!==3)throw Error("usage: node registry-admission-history-v1.mjs --self-test|trace.jsonl");
if(process.argv[2]==="--self-test"){const r=selfTest();if(JSON.stringify(r)!=="{\"cases\":40320,\"legal\":9080,\"illegal\":31240}")throw Error("coverage changed");console.log(JSON.stringify(r));}
else {const rows=readFileSync(process.argv[2],"utf8").trim().split("\n").map(JSON.parse);let legal=0,admitted=0,denied=0;for(const row of rows){if(!row.snapshot||!checkHistory(row.ops,row.snapshot))throw Error("nonlinearizable observed history "+JSON.stringify(row));legal++;for(const op of row.ops){if(op.ok)admitted++;else denied++;}}if(rows.length!==152)throw Error("trace count");console.log(JSON.stringify({observed:rows.length,legal,admitted,denied}));}
