// Abstract two-pool snapshot interleavings; one write per pool, no memory-model refinement.
function verify(){
 // One writer transition per pool. The snapshot invocation precedes the
 // first lock acquisition and its response follows the last release.
 // Compare observed pair against all actual states in that interval.
 const protocols={locked:["acquireA","acquireB","readA","readB","releaseB","releaseA"],split:["acquireA","readA","releaseA","acquireB","readB","releaseB"]};
 function explore(protocol,order){
  let histories=0,violations=0,steps=0,examples=[];
  function visit(s,trace){
   if(s.pc===protocol.length&&s.a&&s.b){
    histories++;
    if(!s.possible.includes(2*s.ra+s.rb)){violations++;if(examples.length<1)examples.push(trace.join(","));}
    return;
   }
   const actions=[];
   if(s.pc<protocol.length)actions.push(protocol[s.pc]);
   if(!s.a&&!s.la&&(order!=="BA"||s.b))actions.push("writeA");
   if(!s.b&&!s.lb&&(order!=="AB"||s.a))actions.push("writeB");
   for(const op of actions){
    let t={...s,possible:s.possible.slice()};
    switch(op){
     case "writeA":t.a=1;break;
     case "writeB":t.b=1;break;
     case "acquireA":if(s.la)throw Error("double lock");t.la=true;break;
     case "acquireB":if(s.lb)throw Error("double lock");t.lb=true;break;
     case "readA":if(!s.la)throw Error("unprotected local read");t.ra=s.a;break;
     case "readB":if(!s.lb)throw Error("unprotected local read");t.rb=s.b;break;
     case "releaseA":if(!s.la)throw Error("unheld lock");t.la=false;break;
     case "releaseB":if(!s.lb)throw Error("unheld lock");t.lb=false;break;
     default:throw Error("invalid operation");
    }
    if(!op.startsWith("write"))t.pc++;
    if(s.pc===0&&t.pc===1)t.possible=[2*t.a+t.b];
    else if(s.pc>0&&s.pc<protocol.length)t.possible.push(2*t.a+t.b);
    steps++;visit(t,[...trace,op]);
   }
  }
  visit({pc:0,a:0,b:0,la:false,lb:false,ra:-1,rb:-1,possible:[]},[]);
  return {histories,violations,steps,examples};
 }
 const result={};
 for(const [name,protocol] of Object.entries(protocols))for(const order of ["AB","BA","independent"]){result[name+"_"+order]=explore(protocol,order);}
 for(const order of ["AB","BA","independent"])if(result["locked_"+order].violations!==0||!result["locked_"+order].histories)throw Error("locked snapshot failed");
 if(!result.split_AB.violations||!result.split_independent.violations)throw Error("split read mutation not detected");
 return result;
}
console.log(JSON.stringify(verify()));
