// Candidate portable reference. Input must be plain decoded JSON, not hostile JS objects.
function makeCertificateApi(){
 const VERSION="atto-closure-frame-pair-certificate-v1", MAX=(1n<<64n)-1n;
 const dense=(a,max)=>Array.isArray(a)&&a.length<=max&&Array.from(a).every((_,i)=>Object.hasOwn(a,i));
 const keys=(o,w)=>o!==null&&typeof o==="object"&&!Array.isArray(o)&&
   Object.keys(o).length===w.length&&w.every(k=>Object.hasOwn(o,k));
 const uint=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,19})$/.test(x)&&BigInt(x)<=MAX;
 const power=x=>x>0n&&(x&(x-1n))===0n;
 const cellOps=["begin","use","drop"], otherOps=["nop","suspend","exit"];
 function parse(p){
  if(!keys(p,["capacity","baseAlignment","cells","nodes"])||!uint(p.capacity)||!uint(p.baseAlignment)||
    !power(BigInt(p.baseAlignment))||!dense(p.cells,32)||p.cells.length<1||
    !dense(p.nodes,128)||p.nodes.length<1)return null;
  const capacity=BigInt(p.capacity),base=BigInt(p.baseAlignment),cells=[];
  for(const c of p.cells){
   if(!keys(c,["offset","size","align"])||!uint(c.offset)||!uint(c.size)||!uint(c.align))return null;
   const offset=BigInt(c.offset),size=BigInt(c.size),align=BigInt(c.align);
   if(size===0n||!power(align)||align>base||offset%align!==0n||offset>capacity||size>capacity-offset)return null;
   cells.push({offset,size});
  }
  for(const n of p.nodes){
   if(!n||typeof n!=="object")return null;
   const withCell=cellOps.includes(n.op);
   if(!withCell&&!otherOps.includes(n.op))return null;
   if(!keys(n,withCell?["op","cell","next"]:["op","next"])||
      (withCell&&(!Number.isInteger(n.cell)||n.cell<0||n.cell>=cells.length))||
      !dense(n.next,p.nodes.length)||new Set(n.next).size!==n.next.length||
      !n.next.every(j=>Number.isInteger(j)&&j>=0&&j<p.nodes.length)||
      (n.op==="exit"?n.next.length!==0:n.next.length===0))return null;
  }
  const projections=[];
  for(let i=0;i<cells.length;i++){
   projections.push({i,j:-1,count:2,overlap:false});
   for(let j=i+1;j<cells.length;j++){
    const a=cells[i],b=cells[j];
    projections.push({i,j,count:4,overlap:a.offset<b.offset+b.size&&b.offset<a.offset+a.size});
   }
  }
  return {nodes:p.nodes,projections};
 }
 function step(n,m,p){
  if(n.op==="suspend"||n.op==="exit")return m===0?0:-1;
  if(n.op==="nop")return m;
  const bit=n.cell===p.i?1:n.cell===p.j?2:0;
  if(bit===0)return m;
  if(n.op==="begin")return (m&bit)?-1:m|bit;
  if(!(m&bit))return -1;
  return n.op==="drop"?m^bit:m;
 }
 function check(problem,cert,mutation=0){
  const q=parse(problem);
  if(!q||!keys(cert,["version","masks"])||cert.version!==VERSION||
    !dense(cert.masks,q.projections.length)||cert.masks.length!==q.projections.length)return false;
  for(let k=0;k<q.projections.length;k++){
   const p=q.projections[k],masks=cert.masks[k],lim=(1<<p.count)-1;
   if(!dense(masks,q.nodes.length)||masks.length!==q.nodes.length||
     !masks.every(x=>Number.isInteger(x)&&x>=0&&x<=lim)||!(masks[0]&1))return false;
   for(let i=0;i<q.nodes.length;i++)for(let m=0;m<p.count;m++)if(masks[i]&(1<<m)){
    if(mutation!==1&&p.overlap&&m===3)return false;
    const out=step(q.nodes[i],m,p);
    if(out<0||(mutation!==1&&p.overlap&&out===3))return false;
    if(mutation!==2)for(const j of q.nodes[i].next)if(!(masks[j]&(1<<out)))return false;
   }
  }
  return true;
 }
 function propose(problem){
  const q=parse(problem);if(!q)return null;
  const masks=q.projections.map(p=>{
   const c=q.nodes.map(()=>0),todo=[[0,0]];c[0]=1;
   for(let at=0;at<todo.length;at++){
    const [i,m]=todo[at],out=step(q.nodes[i],m,p);if(out<0)continue;
    for(const j of q.nodes[i].next)if(!(c[j]&(1<<out))){c[j]|=1<<out;todo.push([j,out]);}
   }
   return c;
  });
  return {version:VERSION,masks};
 }
 return {verify:(p,c)=>check(p,c),propose,mutationCheck:check};
}
const api=makeCertificateApi();
export const verifyClosureFrameCertificate=api.verify;
export const proposeClosureFrameCertificate=api.propose;
// Explicit test-only mutation hook; compiler admission must use verifyClosureFrameCertificate.
export const testOnlyMutationCheck=api.mutationCheck;
