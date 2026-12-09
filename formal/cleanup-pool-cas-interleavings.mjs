// SOURCE_FREE_MODEL_ONLY. Two workers, two operations, six phases, unbounded abstract revision within finite exploration.
// Operations name current slots, not external tickets. No generation wrap, real atomic implementation, fairness or compiler refinement.
function poolInterleavings(capacity,mutation="none"){
 const initial=()=>({rev:0,slots:[0,0],pins:[0,0],charge:0});
 const copy=x=>JSON.parse(JSON.stringify(x));
 const actions=["reserve0","reserve1","commit0","commit1","cancel0","cancel1","claim0","claim1","finish0","finish1","retire0","retire1"];
 const weight=[2,3];
 function op(s,a,mut="none"){
   const i=Number(a.at(-1)),k=a.slice(0,-1),p=s.slots[i];let next=-1,delta=0,pin=s.pins[i];
   if(k==="reserve"&&p===0&&s.charge+weight[i]<=capacity){next=1;delta=weight[i];pin=1;}
   if(k==="commit"&&p===1)next=2;
   if(k==="cancel"&&p===1){next=0;delta=-weight[i];pin=0;}
   if(k==="cancel"&&p===2)next=3;
   if(k==="claim"&&(p===2||p===3))next=4;
   if(k==="finish"&&p===4)next=5;
   if(k==="retire"&&(p===5||(mut==="early_retire"&&p===4))){next=0;delta=-weight[i];pin=0;}
   if(next<0)return {ok:false,state:s};
   const t=copy(s);t.rev++;t.slots[i]=next;t.charge+=delta;t.pins[i]=pin;return {ok:true,state:t};
 }
 function invariant(s){if(s.charge!==s.slots.reduce((a,p,i)=>a+(p?weight[i]:0),0)||s.charge>capacity||s.pins.some((p,i)=>p!==(s.slots[i]?1:0)))throw Error("ledger conservation");}
 function validTransition(before,after,a){
   const i=Number(a.at(-1)),k=a.slice(0,-1),p=before.slots[i],n=after.slots[i];
   const allowed={reserve:[[0,1]],commit:[[1,2]],cancel:[[1,0],[2,3]],claim:[[2,4],[3,4]],finish:[[4,5]],retire:[[5,0]]};
   if(after.slots[1-i]!==before.slots[1-i]||!allowed[k].some(([x,y])=>p===x&&n===y))throw Error("illegal linearized phase");
 }
 const bases=[],todo=[initial()],seen=new Set();
 for(let i=0;i<todo.length;i++){const s=todo[i],key=JSON.stringify(s.slots);if(seen.has(key))continue;seen.add(key);bases.push(s);for(const a of actions){const x=op(s,a);if(x.ok)todo.push(x.state);}}
 let histories=0,retries=0,accepted=0,denied=0;
 for(const base of bases)for(const a of actions)for(const b of actions){
   const stack=[{s:base,w:[{a,stage:0},{a:b,stage:0}]}];
   while(stack.length){const x=stack.pop();
     if(x.w.every(w=>w.stage===2)){histories++;invariant(x.s);continue;}
     for(let i=0;i<2;i++){const w=x.w[i];if(w.stage===2)continue;
       const y=copy(x),v=y.w[i];
       if(v.stage===0){v.snapshot=copy(y.s);v.candidate=op(v.snapshot,v.a,mutation);v.stage=1;}
       else if(v.snapshot.rev!==y.s.rev&&mutation!=="stale_cas"){v.stage=0;retries++;}
       else{
         const expected=op(y.s,v.a);
         if(v.candidate.ok){validTransition(y.s,v.candidate.state,v.a);if(JSON.stringify(expected.state)!==JSON.stringify(v.candidate.state))throw Error("stale snapshot published");y.s=v.candidate.state;accepted++;}
         else{if(expected.ok)throw Error("stale denial");denied++;}
         v.stage=2;invariant(y.s);
       }
       stack.push(y);
     }
   }
 }
 return {capacity,baseStates:bases.length,simultaneouslyChargedStates:bases.filter(s=>s.slots.every(Boolean)).length,histories,retries,accepted,denied};
}
function selfTest(){
 const baseline=[poolInterleavings(4),poolInterleavings(5)];
 if(baseline[0].simultaneouslyChargedStates!==0||baseline[1].simultaneouslyChargedStates!==25||!baseline.every(x=>x.retries))throw Error("coverage");
 const mutations={};for(const m of ["stale_cas","early_retire"]){try{poolInterleavings(5,m)}catch(e){mutations[m]=e.message;continue}throw Error("undetected "+m);}
 return {baseline,mutations};
}
console.log(JSON.stringify(selfTest()));
