// SOURCE_FREE_MODEL_ONLY: bounded, linearized lease identity model; not runtime synchronization proof.
function verifyPinLeases() {
 const assert=(b,m)=>{if(!b)throw Error(m)};
 // Two independent record slots, two distinct leases per generation.
 // No counter wrap. This abstracts linearized operations, not synchronization.
 const initial=[{g:0,live:false,issued:0,active:0},{g:0,live:false,issued:0,active:0}];
 const key=s=>JSON.stringify(s), seen=new Set([key(initial)]), q=[initial];
 let attempts=0,accepted=0,denied=0;
 function step(s,i,g,op,p){
  const x=s[i],y={...x},bit=1<<p;
  if(op==="admit"){
   if(x.live||g!==x.g||x.g>=2)return null;
   Object.assign(y,{g:g+1,live:true,issued:0,active:0});
  }else{
   if(!x.live||g!==x.g)return null;
   if(op==="pin"){if(x.issued&bit)return null;y.issued|=bit;y.active|=bit}
   else if(op==="unpin"){if(!(x.active&bit))return null;y.active&=~bit}
   else if(op==="retire"){if(x.active)return null;y.live=false;y.issued=0}
  }
  const t=s.slice();t[i]=y;return t;
 }
 function oracle(s,i,g,op,p){
  const x=s[i];
  const ever=[0,1].filter(j=>(x.issued&(1<<j))!==0);
  const current=[0,1].filter(j=>(x.active&(1<<j))!==0);
  if(g!==x.g)return false;
  switch(op){
   case "admit":return !x.live&&x.g<2;
   case "pin":return x.live&&!ever.includes(p);
   case "unpin":return x.live&&current.includes(p);
   case "retire":return x.live&&current.length===0;
  }
 }
 for(let k=0;k<q.length;k++){
  const s=q[k];
  for(const x of s){
   assert((x.active&~x.issued)===0,"active not issued");
   assert(x.live||(!x.active&&!x.issued),"retired live lease");
  }
  for(let i=0;i<2;i++)for(let g=0;g<=2;g++)for(const op of ["admit","pin","unpin","retire"])for(let p=0;p<(op==="pin"||op==="unpin"?2:1);p++){
   attempts++;const t=step(s,i,g,op,p);
   assert(Boolean(t)===oracle(s,i,g,op,p),"admission discrepancy");
   if(!t){denied++;continue}
   accepted++;assert(key(t[1-i])===key(s[1-i]),"sibling changed");
   assert(t[i].g>=s[i].g,"generation decreased");
   if(op==="retire")assert(s[i].active===0,"premature retire");
   if(op==="unpin")assert((s[i].active^t[i].active)===(1<<p),"unpin removed wrong lease");
   if(op==="pin")assert(!(s[i].issued&(1<<p)),"replayed lease");
   const h=key(t);if(!seen.has(h)){seen.add(h);q.push(t)}
  }
 }
 let s=step(initial,0,0,"admit",0);
 s=step(s,0,1,"pin",0);s=step(s,0,1,"pin",1);
 assert(!step(s,0,1,"retire",0),"retired pinned");
 s=step(s,0,1,"unpin",0);
 assert(!step(s,0,1,"unpin",0),"duplicate release");
 assert(!step(s,0,1,"pin",0),"reissued lease");
 assert(!step(s,0,1,"retire",0),"remaining pin ignored");
 s=step(s,0,1,"unpin",1);s=step(s,0,1,"retire",0);s=step(s,0,1,"admit",0);s=step(s,0,2,"pin",0);
 assert(!step(s,0,1,"unpin",0),"old-generation release");
 return {states:seen.size,attempts,accepted,denied,targeted_negative_controls:5};
}
console.log(JSON.stringify(verifyPinLeases()));
