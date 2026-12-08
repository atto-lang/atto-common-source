// HOST_REFERENCE_ONLY: finite placement oracle. No actual allocation, source compilation or lifetime proof.
function verifyPlacement(){
 const eq=(a,b)=>a===b;
 const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
 // Candidate scalar inline aggregates versus independently allocated dynamic buffer.
 // Existing preallocated destination is an authenticated, disjoint, lifetime-valid
 // place; this model deliberately excludes acquisition and lifetime proof itself.
 function decide(f,mutant=""){
   if(!f.proof||f.life==="unknown")return "reject";
   if(f.kind==="inline"){
     if(f.life==="frame"&&!f.identity&&f.bytes<=f.stack)return "frame";
     if(f.destination&&f.bytes<=f.destBudget)return "provided_inline";
     if(mutant==="implicit_box"&&f.alloc&&f.region&&f.bytes<=f.heap)return "new_backing";
     return "reject";
   }
   if(f.bytes===0)return "empty_sentinel";
   if(f.region&&(f.alloc||mutant==="ignore_effect")&&f.bytes<=f.heap)return "new_backing";
   return "reject";
 }
 function oracle(f){
   if(!f.proof||f.life==="unknown")return "reject";
   const options=f.kind==="inline"?
     [["frame",f.life==="frame"&&!f.identity&&f.stack>=f.bytes],["provided_inline",f.destination&&f.destBudget>=f.bytes]]:
     [["empty_sentinel",f.bytes===0],["new_backing",f.bytes>0&&f.alloc&&f.region&&f.heap>=f.bytes]];
   return options.find(x=>x[1])?.[0]??"reject";
 }
 let cases=0,counts={},mutants=0;
 for(const kind of ["inline","dynamic"])for(const life of ["frame","owner","destination","unknown"])
 for(const proof of [false,true])for(const identity of [false,true])
 for(const destination of [false,true])for(const region of [false,true])for(const alloc of [false,true])
 for(const bytes of [0,8,16,64,4294967296])for(const stack of [0,8,64])
 for(const destBudget of [0,8,64])for(const heap of [0,8,64]){
  const f={kind,life,proof,identity,destination,region,alloc,bytes,stack,destBudget,heap};
  const got=decide(f);
  assert(eq(got,oracle(f)),"oracle mismatch");
  assert(got!=="new_backing"||(kind==="dynamic"&&alloc&&region&&bytes<=heap),"effect violation");
  assert(got!=="frame"||(kind==="inline"&&life==="frame"&&!identity&&bytes<=stack),"frame violation");
  assert(got!=="provided_inline"||(kind==="inline"&&destination&&bytes<=destBudget),"destination violation");
  counts[got]=(counts[got]??0)+1;cases++;
 }
 const sample={kind:"inline",life:"owner",proof:true,identity:false,destination:false,region:true,alloc:true,bytes:8,stack:0,destBudget:0,heap:8};
 for(const [m,f] of [["implicit_box",sample],["ignore_effect",{...sample,kind:"dynamic",alloc:false}]]){
   assert(decide(f,m)!==oracle(f),"mutant escaped");mutants++;
 }
 return {cases,counts,mutants};
}
console.log(JSON.stringify(verifyPlacement()));
