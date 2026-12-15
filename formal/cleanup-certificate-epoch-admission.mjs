// SOURCE_FREE_MODEL_ONLY. Three code generations, fixed context budgets, serialized transitions.
// Epoch denotes immutable verified code+certificate identity; old frames retain it.
// No actual pin manager, concurrent scheduler, compiler or physical stack claim.
function checkAdmissionModel(mut="none"){
 const initial={current:1,frames:[],pending:null,charged:0,phase:"run",scratch:0};
 const budget=4, reserve=3;
 const seen=new Set([JSON.stringify(initial)]),q=[initial];
 let edges=0,denied=0,upgrades=0,oldDispatch=0,rollback=0;
 const check=s=>{
   const sum=s.frames.reduce((a,f)=>a+f.bytes,0)+(s.pending?.bytes||0);
   if(s.charged!==sum||sum>budget)throw Error("charge conservation");
   if(s.frames.some(f=>f.bound>reserve)||s.pending?.bound>reserve)throw Error("unfunded certificate");
   if(s.phase==="handler"){
     const f=s.frames.at(-1);
     if(!f||s.scratch!==f.bound)throw Error("incorrect retained bound");
   }else if(s.scratch!==0)throw Error("scratch leak");
   if(s.phase!=="run"&&s.pending)throw Error("pending transaction during unwind");
 };
 const add=s=>{edges++;check(s);const k=JSON.stringify(s);if(!seen.has(k)){seen.add(k);q.push(s)}};
 for(let i=0;i<q.length;i++){
   const s=q[i];check(s);
   if(s.phase==="run"){
     if(s.current<3){upgrades++;add({...s,current:s.current+1});}
     if(!s.pending){
       for(let epoch=1;epoch<=3;epoch++)for(let bytes=1;bytes<=2;bytes++)for(let bound=1;bound<=4;bound++){
         if((epoch===s.current||mut==="stale_admit")&&bound<=reserve&&s.charged+bytes<=budget){
           if(epoch!==s.current)throw Error("stale admission");
           add({...s,pending:{epoch,bytes,bound},charged:s.charged+bytes});
         }else denied++;
       }
       add({...s,phase:"unwind"});
     }else{
       const p=s.pending;
       if(p.epoch===s.current||mut==="stale_commit"){
         if(p.epoch!==s.current)throw Error("stale commit");
         add({...s,pending:null,frames:[...s.frames,p]});
       }else denied++;
       rollback++;add({...s,pending:null,charged:s.charged-(mut==="lost_refund"?0:p.bytes)});
     }
   }else if(s.phase==="unwind"&&s.frames.length){
     const f=s.frames.at(-1);if(f.epoch!==s.current)oldDispatch++;
     const dispatchEpoch=mut==="redirect_old"?s.current:f.epoch;
     if(dispatchEpoch!==f.epoch)throw Error("redirected pinned cleanup");
     add({...s,phase:"handler",scratch:mut==="underreserve"?f.bound-1:f.bound});
   }else if(s.phase==="handler"){
     const f=s.frames.at(-1);add({...s,phase:"unwind",scratch:0,frames:s.frames.slice(0,-1),charged:s.charged-(mut==="double_refund"?2:1)*f.bytes});
   }
 }
 return {states:seen.size,edges,denied,upgrades,oldDispatch,rollback};
}
function tests(){const result=checkAdmissionModel();for(const k of ["oldDispatch","rollback","upgrades"])if(!result[k])throw Error("vacuous "+k);const mutations={};for(const m of ["stale_admit","stale_commit","lost_refund","redirect_old","underreserve","double_refund"]){try{checkAdmissionModel(m)}catch(e){mutations[m]=e.message;continue}throw Error("undetected "+m)}return {...result,mutations};}
console.log(JSON.stringify(tests()));
