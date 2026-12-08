// Proposed atomic supervisor-local delivery/ack abstraction; not implemented mailbox wiring.
function verify(){
 // Abstract supervisor delivery: retained terminal receipts, bounded mailbox,
 // single serialized producer, acknowledgement only after acceptance.
 const init={ret:[1,1,1],queue:[],accepted:[0,0,0],acked:[0,0,0],cursor:0},key=JSON.stringify;
 function step(s,e,m){
  const n=JSON.parse(key(s));
  if(e==="consume"){if(n.queue.length)n.queue.shift();return n;}
  if(e==="deliver"){
   for(let k=0;k<3;k++){
    const i=(s.cursor+k)%3;if(!s.ret[i])continue;
    n.cursor=(i+1)%3;
    if(n.queue.length===2){if(m==="ack-on-full"){n.ret[i]=0;n.acked[i]=1;}return n;}
    if(!n.accepted[i]||m==="duplicate"){n.queue.push(i);n.accepted[i]++;}
    if(m!=="no-ack"){n.ret[i]=0;n.acked[i]=1;}
    return n;
   }
  }
  if(e==="deny"){if(m==="ack-on-denial"){const i=n.ret.indexOf(1);if(i>=0){n.ret[i]=0;n.acked[i]=1;}}return n;}
  return n;
 }
 function run(m){
  let q=[init],seen=new Set([key(init)]),edges=0,assertions=0;const a=x=>{assertions++;if(!x)throw Error("invariant");};
  for(let j=0;j<q.length;j++)for(const e of ["consume","deliver","deny"]){
   const s=q[j],n=step(s,e,m);edges++;
   a(n.queue.length<=2);a(new Set(n.queue).size===n.queue.length);
   for(let i=0;i<3;i++){
    a(!n.acked[i]||n.accepted[i]===1);a(n.accepted[i]<=1);a(n.ret[i]+n.acked[i]===1);
    if(n.accepted[i]>s.accepted[i])a(n.acked[i]===1);
    if(e==="deny")a(n.ret[i]===s.ret[i]);
    if(e==="deliver"&&s.queue.length===2)a(n.ret[i]===s.ret[i]);
   }
   if(!seen.has(key(n))){seen.add(key(n));q.push(n);}
  }
  return {states:q.length,edges,assertions};
 }
 const result=run(null);let rejected=0;
 // "duplicate" is deliberately not a reachable mutation of atomic ack:
 // a no-ack variant exercises that prerequisite directly.
 for(const m of ["ack-on-full","ack-on-denial","no-ack"]){let bad=false;try{run(m)}catch(e){bad=true;}if(!bad)throw Error(m);rejected++;}
 return {...result,rejected};
}
console.log(JSON.stringify(verify()));
