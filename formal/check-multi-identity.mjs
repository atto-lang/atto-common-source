// Restricted abstract model: two distinct authenticated lease SSA identities.
// Rights lattice 0 < read (1) < write (2). Selector is a set of possible IDs.
// Concrete access checks are independent of the abstract transfer implementation.
const ops=['read','write','acqA_R','acqA_W','acqB_R','acqB_W','selectA','selectB','release','unknown','suspend','stop','pure'];
const modes=['correct','union_join','kill_only_one','stale_selection','upgrade_read','keep_unknown'];
const initial=[0,0,3];
const need=op=>op==='read'?1:op==='write'?2:0;
function transfer(f,op,mode){
  let [a,b,p]=f;
  if(op==='acqA_R') a=mode==='upgrade_read'?2:1;
  if(op==='acqA_W') a=2;
  if(op==='acqB_R') b=mode==='upgrade_read'?2:1;
  if(op==='acqB_W') b=2;
  if(op==='selectA') p=1;
  if(op==='selectB') p=mode==='stale_selection'?p:2;
  if(op==='release'){
    if(p&1)a=0;
    if((p&2)&&(mode!=='kill_only_one'||p===2))b=0;
  }
  if((op==='unknown'||op==='suspend')&&mode!=='keep_unknown')a=b=0;
  // Successful checked access can strengthen only a uniquely known identity.
  if(need(op)&&p===1)a=Math.max(a,need(op));
  if(need(op)&&p===2)b=Math.max(b,need(op));
  return [a,b,p];
}
function solve(graph,labels,mode){
  const n=graph.length, reach=new Set([0]),queue=[0];
  for(let i=0;i<queue.length;i++)for(const v of graph[queue[i]])if(!reach.has(v)){reach.add(v);queue.push(v);}
  const facts=Array.from({length:n},()=>[2,2,0]);
  facts[0]=initial;
  let changed=true,rounds=0;
  while(changed){
    if(++rounds>n*12+4)throw Error('nonconvergence'); changed=false;
    for(const v of reach){
      if(v===0)continue;
      let f=null;
      for(const u of reach)if(graph[u].includes(v)){
        const t=transfer(facts[u],labels[u],mode);
        f=f===null?t:[(mode==='union_join'?Math.max:Math.min)(f[0],t[0]),(mode==='union_join'?Math.max:Math.min)(f[1],t[1]),f[2]|t[2]];
      }
      if(f&&f.join()!==facts[v].join()){facts[v]=f;changed=true;}
    }
  }
  return facts;
}
function concrete(s,op){
  const {a,b,p,open}=s;
  if(op==='read'||op==='write')return (p===1?a:b)>=need(op)?[s]:[];
  if(op.startsWith('acq')){
    const key=op[3]==='A'?'a':'b';
    return open&&s[key]===0?[{...s,[key]:op.endsWith('_R')?1:2}]:[];
  }
  if(op==='selectA'||op==='selectB')return [{...s,p:op==='selectA'?1:2}];
  if(op==='release')return [{...s,[p===1?'a':'b']:0}];
  if(op==='unknown'||op==='suspend'){
    const out=[];
    // Unknown effects may independently revoke either lease, and may close admission.
    for(const aa of [0,a])for(const bb of [0,b])for(const o of open?[false,true]:[false])out.push({...s,a:aa,b:bb,open:o});
    return out;
  }
  if(op==='stop')return [{...s,open:false}];
  return [s];
}
function canOmit(f,required){return f[2]!==0&&(!(f[2]&1)||f[0]>=required)&&(!(f[2]&2)||f[1]>=required);}
const variants=modes.slice(1),mutants=Object.fromEntries(variants.map(m=>[m,0])),witnesses={};
let graphs=0,states=0,accessChecks=0,omitted=0,retained=0;
function evaluate(graph,labels){
  graphs++;const facts=Object.fromEntries(modes.map(m=>[m,solve(graph,labels,m)]));
  const q=[];
  for(const a of [0,1,2])for(const b of [0,1,2])for(const p of [1,2])q.push({v:0,a,b,p,open:true});
  const key=s=>[s.v,s.a,s.b,s.p,+s.open].join(',');
  const seen=new Set(q.map(key));
  for(let i=0;i<q.length;i++){
    const s=q[i],op=labels[s.v],r=need(op),f=facts.correct[s.v]; states++;
    if(f[0]>s.a||f[1]>s.b||!(f[2]&s.p))throw Error('abstract invariant '+JSON.stringify({graph,labels,s,f}));
    if(r){
      accessChecks++;const safe=(s.p===1?s.a:s.b)>=r;
      if(canOmit(f,r)){omitted++;if(!safe)throw Error('unsafe elimination '+JSON.stringify({graph,labels,s,f}));}else retained++;
      for(const m of variants)if(canOmit(facts[m][s.v],r)&&!safe){mutants[m]++;witnesses[m]??={graph,labels,state:s,facts:facts[m][s.v]};}
    }
    for(const next of concrete(s,op))for(const v of graph[s.v]){
      const x={...next,v},k=key(x);if(!seen.has(k)){seen.add(k);q.push(x);}
    }
  }
}
// Four-node straight line, diamond and loop templates, every label combination.
// A branching selector can choose either immutable lease; meet must cover both.
const templates=[[[1],[2],[3],[]],[[1,2],[3],[3],[]],[[1],[2,3],[1],[2]],[[1,2],[2,3],[1,3],[]]];
for(const g of templates)for(const a of ops)for(const b of ops)for(const c of ops)for(const d of ops)evaluate(g,[a,b,c,d]);
// Directed five-node control: both identities are established, selector changed,
// release must kill exactly possible selected identities; then checked use.
evaluate([[1],[2],[3],[4],[]],['acqA_W','acqB_W','release','selectB','write']);
if(!omitted||!retained||variants.some(m=>!mutants[m]))throw Error('missing coverage '+JSON.stringify(mutants));
console.log(JSON.stringify({graphs,states,accessChecks,omitted,retained,mutants,witnesses},null,2));
