import {verifyClosureFrameCertificate as verify,proposeClosureFrameCertificate as propose,testOnlyMutationCheck as mutationCheck} from '../reference/closure-frame-pair-certificate-v1.mjs';
function exercise(api){
 const {verify,propose,mutationCheck}=api;
 const cell=(offset,size,align=1)=>({offset:String(offset),size:String(size),align:String(align)});
 const layouts=[
  [cell(0,1),cell(1,1),cell(2,1)],
  [cell(0,1),cell(0,2,2),cell(0,1)],
  [cell(0,2,2),cell(1,1),cell(2,2,2)]
 ];
 const problem=(nodes,cells)=>({capacity:"4",baseAlignment:"2",cells,nodes});
 // Independent concrete states and byte occupancy. This oracle does not use
 // the projection transfer, overlap formula, or certificate generation.
 function oracle(p){
  const todo=[[0,[false,false,false]]],seen=new Set();
  function storage(live){
   const bytes=new Set();
   for(let i=0;i<live.length;i++)if(live[i]){
    const c=p.cells[i];for(let b=Number(c.offset);b<Number(c.offset)+Number(c.size);b++){
     if(b>=Number(p.capacity)||bytes.has(b))return false;bytes.add(b);
    }
   }
   return true;
  }
  while(todo.length){
   const [i,prior]=todo.pop(),key=i+":"+prior.join(",");if(seen.has(key))continue;seen.add(key);
   const n=p.nodes[i],live=prior.slice();if(!storage(live))return false;
   if(n.op==="begin"){if(live[n.cell])return false;live[n.cell]=true;}
   else if(n.op==="use"){if(!live[n.cell])return false;}
   else if(n.op==="drop"){if(!live[n.cell])return false;live[n.cell]=false;}
   else if(n.op==="suspend"||n.op==="exit"){if(live.some(Boolean))return false;}
   else if(n.op!=="nop")throw Error("unknown op");
   if(!storage(live))return false;
   for(const j of n.next)todo.push([j,live]);
  }
  return true;
 }
 const ops=[{op:"nop"},{op:"exit"},{op:"suspend"}];
 for(const op of ["begin","use","drop"])for(let cell=0;cell<3;cell++)ops.push({op,cell});
 let cases=0,accepted=0,overlapMutations=0;
 function compare(nodes){
  for(const l of layouts){
   const p=problem(nodes,l),c=propose(p),want=oracle(p);
   if(verify(p,c)!==want)throw Error("projection oracle disagreement "+JSON.stringify(nodes));
   if(mutationCheck(p,c,1)!==want)overlapMutations++;
   cases++;if(want)accepted++;
  }
 }
 const edges2=[[0],[1],[0,1]];
 for(const a of ops)for(const b of ops)for(const x of a.op==="exit"?[[]]:edges2)for(const y of b.op==="exit"?[[]]:edges2)
  compare([{...a,next:x},{...b,next:y}]);
 const topologies=[[[1],[2],[2]],[[1,2],[2],[0]],[[0,1],[0,2],[1]],[[0,1,2],[0,1,2],[0,1,2]],
  [[0],[1],[2]],[[2],[0],[1]],[[1],[0,2],[2]],[[1,2],[1],[2]]];
 for(const a of ops)for(const b of ops)for(const c of ops)for(const e of topologies)
  compare([a,b,c].map((n,i)=>({...n,next:n.op==="exit"?[]:e[i]})));
 // Branch join has either A or B live at node 3, but never both. To drain
 // without path-dependent predicates, use a shared use-free infinite nop
 // loop. This proves safety, not progress or eventual destruction.
 const branch=problem([{op:"nop",next:[1,2]},{op:"begin",cell:0,next:[3]},
  {op:"begin",cell:1,next:[3]},{op:"nop",next:[3]}],layouts[1]);
 const bc=propose(branch);
 if(!verify(branch,bc)||!oracle(branch))throw Error("pair correlation lost");
 // Finite branch paths with independent complete destruction before reuse.
 const cleanup=problem([{op:"nop",next:[1,3]},{op:"begin",cell:0,next:[2]},
  {op:"drop",cell:0,next:[5]},{op:"begin",cell:1,next:[4]},{op:"drop",cell:1,next:[5]},
  {op:"begin",cell:2,next:[6]},{op:"drop",cell:2,next:[7]},{op:"exit",next:[]}],layouts[1]);
 const cert=propose(cleanup);if(!verify(cleanup,cert)||!oracle(cleanup))throw Error("cleanup reuse");
 const omitted=JSON.parse(JSON.stringify(cert));for(const mask of omitted.masks)mask[1]=0;
 if(verify(cleanup,omitted)||!mutationCheck(cleanup,omitted,2))throw Error("edge omission");
 const malformed=[
  {...cleanup,capacity:"04"},{...cleanup,baseAlignment:"3"},
  {...cleanup,cells:[cell("18446744073709551615",2)]},
  {...cleanup,cells:[cell(1,1,2)]},{...cleanup,cells:[cell(0,0)]},
  {...cleanup,nodes:[{op:"begin",cell:3,next:[0]}]},
  {...cleanup,nodes:[{op:"nop",next:[0,0]}]},
  {...cleanup,nodes:[{op:"exit",next:[0]}]},
  {...cleanup,nodes:Array(1)},{...cleanup,nodes:[{op:"nop",next:Array(1)}]},
  {...cleanup,nodes:Array(129)},{...cleanup,cells:Array(33)},{...cleanup,nodes:[{op:"nop",next:Array(129)}]}
 ];
 for(const p of malformed)if(propose(p)!==null||verify(p,cert))throw Error("malformed problem");
 const badCertificates=[null,{...cert,version:"wrong"},{...cert,masks:cert.masks.slice(1)},
  {...cert,masks:Array(cert.masks.length)}, {...cert,masks:cert.masks.map((x,i)=>i===0?Array(x.length):x)},
  {...cert,masks:cert.masks.map((x,i)=>i===0?x.map(()=>15):x)}];
 for(const c of badCertificates)if(verify(cleanup,c))throw Error("malformed certificate");
 const high={capacity:"18446744073709551615",baseAlignment:"1",
  cells:[cell("18446744073709551614",1)],nodes:[{op:"exit",next:[]}]};
 if(!verify(high,propose(high)))throw Error("high boundary");
 if(cases!==3*(34**2+12**3*8)||accepted===0||accepted===cases||overlapMutations===0)throw Error("vacuous");
 return {cases,accepted,rejected:cases-accepted,overlapMutations,omissionMutations:1,malformed:19,directed:3};
}
console.log(JSON.stringify(exercise({verify,propose,mutationCheck})));
