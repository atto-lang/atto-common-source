// Restricted reference planner; not physical compiler stack placement.
import {proposeClosureFrameCertificate as propose,verifyClosureFrameCertificate as verify}
 from './closure-frame-pair-certificate-v1.mjs';
const MAX=(1n<<64n)-1n;
const uint=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<=MAX;
const pow=x=>x>0n&&(x&(x-1n))===0n;
const dense=(a,n)=>Array.isArray(a)&&a.length<=n&&Array.from(a).every((_,i)=>Object.hasOwn(a,i));
const keys=(o,k)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
function alignUp(x,a){const rem=x%a;const d=rem===0n?0n:a-rem;return d>MAX-x?null:x+d;}
export function planClosureFrame(problem){
 if(!keys(problem,['capacity','baseAlignment','cells','nodes'])||!uint(problem.capacity)||!uint(problem.baseAlignment)||
  !dense(problem.cells,32)||problem.cells.length===0)return null;
 const cap=BigInt(problem.capacity),base=BigInt(problem.baseAlignment);
 if(!pow(base))return null;
 const cells=[];
 for(const c of problem.cells){
  if(!keys(c,['size','align'])||!uint(c.size)||!uint(c.align))return null;
  const size=BigInt(c.size),align=BigInt(c.align);
  if(size===0n||size>cap||!pow(align)||align>base)return null;
  cells.push({size,align});
 }
 // Distinct one-byte dummy geometry isolates the lifetime proof. Do not
 // infer interference from the proposed physical offsets themselves.
 const abstract={capacity:String(cells.length),baseAlignment:'1',cells:cells.map((_,i)=>({offset:String(i),size:'1',align:'1'})),nodes:problem.nodes};
 const cert=propose(abstract);
 if(!cert||!verify(abstract,cert))return null;
 const conflict=cells.map(()=>cells.map(()=>false));let k=0;
 for(let i=0;i<cells.length;i++){
  k++; // singleton
  for(let j=i+1;j<cells.length;j++){conflict[i][j]=conflict[j][i]=cert.masks[k++].some(m=>(m&8)!==0);}
 }
 const order=cells.map((_,i)=>i).sort((i,j)=>cells[i].align>cells[j].align?-1:cells[i].align<cells[j].align?1:cells[i].size>cells[j].size?-1:cells[i].size<cells[j].size?1:i-j);
 const offsets=Array(cells.length).fill(null);
 for(const i of order){
  const candidates=[0n];
  for(let j=0;j<cells.length;j++)if(conflict[i][j]&&offsets[j]!==null)candidates.push(offsets[j]+cells[j].size);
  let best=null;
  for(const start of candidates){
   const off=alignUp(start,cells[i].align);
   if(off===null||off>cap||cells[i].size>cap-off)continue;
   if(offsets.some((o,j)=>o!==null&&conflict[i][j]&&off<o+cells[j].size&&o<off+cells[i].size))continue;
   if(best===null||off<best)best=off;
  }
  if(best===null)return null;
  offsets[i]=best;
 }
 const layout={capacity:problem.capacity,baseAlignment:problem.baseAlignment,nodes:problem.nodes,
  cells:cells.map((c,i)=>({offset:String(offsets[i]),size:String(c.size),align:String(c.align)}))};
 // Independent admission: never return a layout that fails the shared
 // geometry + inductive pair-state certificate check.
 if(!verify(layout,cert))return null;
 const used=offsets.reduce((n,o,i)=>o+cells[i].size>n?o+cells[i].size:n,0n);
 return {layout,certificate:cert,used:String(used)};
}
