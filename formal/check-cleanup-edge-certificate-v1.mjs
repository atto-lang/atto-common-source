// Restricted normal/failure/unwind exact-state certificate over trusted CFG.
function verify(g,c){
 const die=m=>{throw Error("E_CLEANUP_CERT "+m)},int=(n,a,b)=>Number.isInteger(n)&&n>=a&&n<=b;
 // Trusted normalized CFG, certificate contains overapproximated exact states.
 // Each state is issued mask, active mask, cleanup phase (0/1).
 if(!int(g.ids,1,6)||!Array.isArray(g.nodes)||!int(g.nodes.length,1,128)||!Array.isArray(c)||c.length!==g.nodes.length)die("inventory");
 const limit=(1<<g.ids)-1, key=s=>s.join(",");
 const sets=c.map(xs=>{if(!Array.isArray(xs)||xs.length>2*3**g.ids)die("state budget");const set=new Set();for(const s of xs){if(!Array.isArray(s)||s.length!==3||!int(s[0],0,limit)||!int(s[1],0,limit)||(s[1]&~s[0])!==0||!int(s[2],0,1)||set.has(key(s)))die("state");set.add(key(s))}return set});
 if(!sets[0].has("0,0,0"))die("entry");
 let checks=0,exits=0,edges=0;
 const edgeKinds={acquire:["ok","fail"],release:["ok","fail"],invoke:["ok","unwind"],cancel:["cancel"],pure:["next"],finish:[]};
 for(let i=0;i<g.nodes.length;i++){
  const n=g.nodes[i],k=edgeKinds[n.op];
  if(!Object.hasOwn(edgeKinds,n.op)||!Array.isArray(n.edges)||n.edges.length!==k.length||!k.every(x=>n.edges.filter(e=>e.kind===x).length===1)||n.edges.some(e=>!int(e.to,0,g.nodes.length-1)))die("edge coverage");
  if(["acquire","release"].includes(n.op)?!int(n.id,0,g.ids-1):n.id!==null)die("id");edges+=n.edges.length;
  for(const [issued,active,phase] of c[i]){
   if(n.op==="finish"){if(active)die("exit outstanding");exits++;continue}
   const bit=1<<(n.id??0);
   for(const e of n.edges){
    let out=[issued,active,phase],possible=true;
    if(n.op==="acquire"&&e.kind==="ok"){possible=!phase&&!(issued&bit);out=[issued|bit,active|bit,phase]}
    if(n.op==="release"&&e.kind==="ok"){possible=!!(active&bit);out=[issued,active&~bit,phase]}
    if(e.kind==="unwind"||e.kind==="cancel")out=[issued,active,1];
    if(possible){checks++;if(!sets[e.to].has(key(out)))die("edge "+i+" "+e.kind)}
   }
  }
 }
 return {checks,exits,edges};
}
function tests(){
 const n=(op,id,es)=>({op,id,edges:es.map(([kind,to])=>({kind,to}))});
 const g={ids:2,nodes:[n("acquire",0,[["ok",1],["fail",8]]),n("acquire",1,[["ok",2],["fail",5]]),n("invoke",null,[["ok",3],["unwind",4]]),n("release",1,[["ok",5],["fail",3]]),n("release",1,[["ok",6],["fail",4]]),n("release",0,[["ok",8],["fail",5]]),n("release",0,[["ok",8],["fail",6]]),n("pure",null,[["next",7]]),n("finish",null,[])]};
 const c=[[[0,0,0]],[[1,1,0]],[[3,3,0]],[[3,3,0]],[[3,3,1]],[[1,1,0],[3,1,0]],[[3,1,1]],[],[[0,0,0],[1,0,0],[3,0,0],[3,0,1]]];
 const r=verify(g,c);let rejected=0;
 const cases=[(g,c)=>c[4]=[],(g,c)=>c[5]=[[3,1,0]],(g,c)=>c[8].push([3,1,1]),(g,c)=>g.nodes[2].edges.pop(),(g,c)=>c[3]=[],(g,c)=>g.nodes[4].edges[1].to=8,(g,c)=>c[0]=[],(g,c)=>g.nodes[1].id=2,(g,c)=>g.nodes[2].edges[1].to=3,(g,c)=>c[8]=[[0,0,0],[1,0,0],[3,0,0]],(g,c)=>c[4]=[[3,3,0]],(g,c)=>c[0].push([0,1,0])];
 for(const [i,m] of cases.entries()){let a=JSON.parse(JSON.stringify(g)),b=JSON.parse(JSON.stringify(c));m(a,b);try{verify(a,b)}catch(e){if(!e.message.startsWith("E_CLEANUP_CERT"))throw e;rejected++;continue}throw Error("accepted mutant "+i)}
 // Independent concrete traversal: one-shot obligation states use sets, not masks.
 // Compare the verifier against all 3-node graphs with arbitrary outcome targets.
 // A correct certificate is accepted iff no reachable finish owns any loan.
 let graphs=0, safe=0, unsafe=0, stateVisits=0, edgeChecks=0;
 const variants=[["acquire",0],["acquire",1],["release",0],["release",1],["invoke",null],["cancel",null],["pure",null],["finish",null]];
 const labels={acquire:["ok","fail"],release:["ok","fail"],invoke:["ok","unwind"],cancel:["cancel"],pure:["next"],finish:[]};
 function assignments(k){let a=[[]];for(let i=0;i<k;i++)a=a.flatMap(xs=>[0,1,2].map(v=>[...xs,v]));return a}
 const inventory=variants.flatMap(([op,id])=>assignments(labels[op].length).map(targets=>n(op,id,labels[op].map((l,i)=>[l,targets[i]]))));
 for(const x of inventory)for(const y of inventory)for(const z of inventory){
   const graph={ids:2,nodes:[x,y,z]}, states=[[],[],[]], pending=[{v:0,issued:new Set(),active:new Set(),closing:false}], seen=new Set();
   let bad=false;
   const mask=s=>[...s].reduce((a,j)=>a+2**j,0);
   for(let j=0;j<pending.length;j++){
     const a=pending[j],st=[mask(a.issued),mask(a.active),Number(a.closing)],key=[a.v,...st].join(",");
     if(seen.has(key))continue;seen.add(key);states[a.v].push(st);stateVisits++;
     const op=graph.nodes[a.v];
     if(op.op==="finish"){bad ||= a.active.size>0;continue}
     for(const edge of op.edges){
       const b={v:edge.to,issued:new Set(a.issued),active:new Set(a.active),closing:a.closing};
       if(op.op==="acquire"&&edge.kind==="ok"){
         if(a.closing||a.issued.has(op.id))continue;
         b.issued.add(op.id);b.active.add(op.id);
       }else if(op.op==="release"&&edge.kind==="ok"){
         if(!a.active.has(op.id))continue;
         b.active.delete(op.id);
       }else if(edge.kind==="unwind"||edge.kind==="cancel")b.closing=true;
       pending.push(b);
     }
   }
   let accepted=true, receipt;
   try{receipt=verify(graph,states)}catch(e){if(!e.message.startsWith("E_CLEANUP_CERT exit outstanding"))throw e;accepted=false}
   if(accepted===bad)throw Error("oracle discrepancy "+JSON.stringify(graph));
   graphs++;if(accepted){safe++;edgeChecks+=receipt.checks}else unsafe++;
 }
 if(!safe||!unsafe)throw Error("missing oracle coverage");
 return {...r,rejected,graphs,safe,unsafe,stateVisits,edgeChecks};
}
console.log(JSON.stringify(tests()));
