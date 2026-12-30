// Abstract normal-edge certificate reference. Only trusted CFG and decoded JSON inputs.
function verifyCertificate(g,c){
 const fail=m=>{throw Error("E_TEMPORAL_CERT "+m)},int=(v,l,h)=>Number.isInteger(v)&&v>=l&&v<=h,shape=(v,ks)=>v!==null&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
 const fields=["unit","compiler","cfg","effects","identity"];
 if(!shape(g,["binding","identities","entry","nodes"])||!shape(g.binding,fields)||!fields.every(k=>typeof g.binding[k]==="string"&&/^[0-9a-f]{64}$/.test(g.binding[k])))fail("trusted binding");
 if(!shape(c,["version","binding","facts","elide"])||c.version!==1||!shape(c.binding,fields)||!fields.every(k=>c.binding[k]===g.binding[k]))fail("certificate binding");
 const ids=g.identities;
 if(!Array.isArray(ids)||!int(ids.length,1,32)||ids.some(x=>typeof x!=="string"||!x.length||x.length>256)||new Set(ids).size!==ids.length)fail("identity inventory");
 const k=ids.length,n=g.nodes?.length;
 if(!Array.isArray(g.nodes)||!int(n,1,256)||!int(g.entry,0,n-1))fail("graph bounds");
 const kinds=["select","acquire_read","acquire_write","release","unknown","suspend","pure","stop_preserve","read","write"];let edges=0;
 for(const x of g.nodes){
  if(!shape(x,["op","id","next"])||!kinds.includes(x.op)||!Array.isArray(x.next)||x.next.length>16||x.next.some(v=>!int(v,0,n-1))||new Set(x.next).size!==x.next.length)fail("edge or operation");
  edges+=x.next.length;
  if(["select","acquire_read","acquire_write"].includes(x.op)?!int(x.id,0,k-1):x.id!==null)fail("operand");
 }
 if(edges>4096)fail("edge budget");
 const reachable=new Set([g.entry]),q=[g.entry];
 for(let i=0;i<q.length;i++)for(const v of g.nodes[q[i]].next)if(!reachable.has(v)){reachable.add(v);q.push(v)}
 if(reachable.size!==n)fail("unreachable node");
 if(!Array.isArray(c.facts)||c.facts.length!==n||!Array.isArray(c.elide)||c.elide.length!==n||c.elide.some(x=>typeof x!=="boolean"))fail("inventory");
 for(const f of c.facts)if(!shape(f,["rights","selected"])||!Array.isArray(f.rights)||f.rights.length!==k||f.rights.some(x=>!int(x,0,2))||!Array.isArray(f.selected)||!int(f.selected.length,1,k)||f.selected.some(x=>!int(x,0,k-1))||new Set(f.selected).size!==f.selected.length)fail("fact shape");
 const entry=c.facts[g.entry];if(entry.rights.some(x=>x!==0)||entry.selected.length!==k)fail("entry authority");
 let omitted=0,retained=0;
 for(let i=0;i<n;i++){
  const f=c.facts[i],x=g.nodes[i],op=x.op,r=op==="read"?1:op==="write"?2:0;
  if(c.elide[i]){if(!r||f.selected.some(j=>f.rights[j]<r))fail("unproved omission "+i);omitted++}else if(r)retained++;
  const out={rights:f.rights.slice(),selected:f.selected.slice()};
  if(op==="select")out.selected=[x.id];
  if(op==="acquire_read"||op==="acquire_write")out.rights[x.id]=op==="acquire_read"?1:2;
  if(op==="release")for(const j of f.selected)out.rights[j]=0;
  if(op==="unknown"||op==="suspend")out.rights.fill(0);
  if(r&&f.selected.length===1)out.rights[f.selected[0]]=Math.max(out.rights[f.selected[0]],r);
  for(const v of x.next){const to=c.facts[v];if(to.rights.some((a,j)=>a>out.rights[j])||out.selected.some(j=>!to.selected.includes(j)))fail("edge "+i+"->"+v)}
 }
 return {nodes:n,edges,omitted,retained};
}
function testCertificate(){
 const binding=Object.fromEntries(["unit","compiler","cfg","effects","identity"].map((x,i)=>[x,String(i+1).repeat(64)])),node=(op,next,id=null)=>({op,id,next}),f=(a,b,selected=[0,1])=>({rights:[a,b],selected}),clone=x=>JSON.parse(JSON.stringify(x));
 const g={binding,identities:["A","B"],entry:0,nodes:[node("acquire_write",[1],0),node("acquire_write",[2],1),node("pure",[3,4]),node("select",[5],0),node("select",[5],1),node("read",[6]),node("release",[7]),node("write",[8]),node("suspend",[9]),node("read",[])]};
 const c={version:1,binding:{...binding},facts:[f(0,0),f(2,0),f(2,2),f(2,2),f(2,2),f(2,2),f(2,2),f(0,0),f(0,0),f(0,0)],elide:[false,false,false,false,false,true,false,false,false,false]};
 const diamond=verifyCertificate(g,c);if(diamond.omitted!==1||diamond.retained!==2)throw Error("inventory");
 let rejected=0;
 const cases=[
 (g,c)=>c.binding.cfg="0".repeat(64),(g,c)=>c.binding.effects="0".repeat(64),(g,c)=>c.facts[0].rights[0]=1,(g,c)=>c.facts[5].selected=[0],(g,c)=>c.facts[7].rights[1]=2,(g,c)=>c.elide[7]=true,(g,c)=>c.facts[9].rights[0]=1,(g,c)=>c.elide[9]=true,(g,c)=>c.elide[6]=true,(g,c)=>c.facts.pop(),(g,c)=>c.facts[5].selected=[],(g,c)=>c.facts[5].selected=[0,0],(g,c)=>g.nodes[3].next=[999],(g,c)=>g.nodes[3].op="ffi",(g,c)=>g.nodes[2].next=[3],(g,c)=>g.identities[1]="A",(g,c)=>c.version=2];
 function reject(a,b,label){try{verifyCertificate(a,b)}catch(e){if(!String(e.message).startsWith("E_TEMPORAL_CERT"))throw e;rejected++;return}throw Error("accepted mutation "+label)}
 for(const [i,m] of cases.entries()){const a=clone(g),b=clone(c);m(a,b);reject(a,b,i)}
 const l={binding,identities:["A","B"],entry:0,nodes:[node("acquire_read",[1],0),node("select",[2],0),node("read",[3]),node("release",[0])]};
 const lc={version:1,binding,facts:[f(0,0),f(1,0),f(1,0,[0]),f(1,0,[0])],elide:[false,false,true,false]};
 const loop=verifyCertificate(l,lc);if(loop.omitted!==1)throw Error("loop");
 const weak=clone(l);weak.nodes[2].op="write";reject(weak,lc,"shared write");
 if(verifyCertificate(g,{...c,elide:c.elide.map(()=>false)}).omitted!==0)throw Error("retain");
 return {validCertificates:3,rejected,diamond,loop};
}
console.log(JSON.stringify(testCertificate()));
