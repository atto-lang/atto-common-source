// SOURCE_FREE_REFERENCE_ONLY. Restricted normalized CFG, not production MIR.
// Capture lifetime/effect and selected-route facts must be established by upstream analysis.
// No concurrency, exceptions inside a handler, dynamic frame chains, or physical allocation proof.
function verifyCleanupCFG(p) {
  const fail=(why)=>{throw Error(why)};
  const int=(n,max=0xffffffff)=>Number.isInteger(n)&&n>=0&&n<=max;
  const id=n=>typeof n==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(n);
  if(!p||!int(p.capacity)||!int(p.maxRecords,65535)||!id(p.entry)||!Array.isArray(p.blocks)||p.blocks.length===0||p.blocks.length>4096)fail("program shape");
  const blocks=new Map();
  for(const b of p.blocks){
    if(!b||!id(b.id)||blocks.has(b.id)||!Array.isArray(b.ops)||b.ops.length>4096||!Array.isArray(b.next)||b.next.length>2||new Set(b.next).size!==b.next.length)fail("block shape");
    blocks.set(b.id,b);
  }
  if(!blocks.has(p.entry))fail("entry");
  for(const b of blocks.values())for(const n of b.next)if(!blocks.has(n))fail("edge");
  const empty={top:0,active:[],pending:null};
  const seen=new Map([[p.entry,JSON.stringify(empty)]]),todo=[p.entry];
  let terminals=0,steps=0,highWater=0;
  for(let cursor=0;cursor<todo.length;cursor++){
    const b=blocks.get(todo[cursor]),s=JSON.parse(seen.get(b.id));
    for(const o of b.ops){
      steps++;
      if(!o||typeof o.op!=="string")fail("op shape");
      const pending=s.pending,top=s.active[s.active.length-1];
      switch(o.op){
        case "reserve":{
          if(pending||!id(o.id)||s.active.some(r=>r.id===o.id)||s.active.length>=p.maxRecords)fail("reservation");
          if(!["inline_frame","bounded_context_cleanup_substack"].includes(o.storage))fail("storage");
          if(!int(o.size)||!int(o.align,64)||o.align===0||(o.align&(o.align-1))!==0||!Array.isArray(o.captures)||o.captures.length>256||!["defer","recover"].includes(o.kind))fail("layout");
          const start=Math.ceil(s.top/o.align)*o.align,end=start+o.size;
          if(end>p.capacity)fail("capacity");
          let last=0;
          const captures=o.captures.map(c=>{
            if(!c||!int(c.offset)||!int(c.size)||c.size===0||!int(c.align,64)||c.align===0||(c.align&(c.align-1))!==0||c.align>o.align||c.offset%c.align!==0||c.offset<last||c.offset+c.size>o.size||!["copy","take","borrow","borrow_mut"].includes(c.mode)||typeof c.suspendSafe!=="boolean")fail("capture layout");
            last=c.offset+c.size;
            return {offset:c.offset,size:c.size,align:c.align,mode:c.mode,suspendSafe:c.suspendSafe};
          });
          s.pending={id:o.id,kind:o.kind,old:s.top,start,end,captures,initialized:0,consumed:false};
          highWater=Math.max(highWater,end);
          break;
        }
        case "init":
          if(!pending||pending.id!==o.id||o.index!==pending.initialized||pending.initialized>=pending.captures.length)fail("init order");
          pending.initialized++;break;
        case "commit":
          if(!pending||pending.id!==o.id||pending.initialized!==pending.captures.length)fail("partial commit");
          s.active.push(pending);s.top=pending.end;s.pending=null;break;
        case "rollback":
          if(!pending||pending.id!==o.id||!Array.isArray(o.destroyed)||o.destroyed.length!==pending.initialized||o.destroyed.some((v,i)=>v!==pending.initialized-1-i))fail("rollback order");
          s.pending=null;break;
        case "invoke":
          if(pending||!top||top.id!==o.id||top.consumed)fail("invoke order");
          if(top.kind==="recover"&&o.route!=="selected_recover")fail("recover route");
          top.consumed=true;break;
        case "skip":
          if(pending||!top||top.id!==o.id||top.consumed||top.kind!=="recover"||!["normal","caught_throw","panic","cancel","overflow"].includes(o.route))fail("skip");
          top.consumed=true;break;
        case "retire":
          if(pending||!top||top.id!==o.id||!top.consumed||!Array.isArray(o.destroyed)||o.destroyed.length!==top.initialized||o.destroyed.some((v,i)=>v!==top.initialized-1-i))fail("retire order");
          s.active.pop();s.top=top.old;break;
        case "suspend":
          if(pending||s.active.some(r=>r.captures.some(c=>!c.suspendSafe)))fail("suspend");
          break;
        default:fail("unknown operation");
      }
    }
    if(!b.next.length){terminals++;if(s.pending||s.active.length||s.top!==0)fail("live terminal");}
    const state=JSON.stringify(s);
    for(const n of b.next){
      if(seen.has(n)){if(seen.get(n)!==state)fail("incompatible join or accumulating loop");}
      else{seen.set(n,state);todo.push(n);}
    }
  }
  if(seen.size!==blocks.size||!terminals)fail("unreachable block or no exit");
  return {blocks:seen.size,steps,terminals,highWater};
}

function testCleanupCFG(){
  const assert=(x,m)=>{if(!x)throw Error(m)};
  const reserve=(id,size=8,kind="defer",safe=true)=>({op:"reserve",id,size,align:8,storage:"inline_frame",kind,captures:size?[{offset:0,size,align:8,mode:"take",suspendSafe:safe}]:[]});
  const init=id=>({op:"init",id,index:0}),commit=id=>({op:"commit",id}),invoke=id=>({op:"invoke",id}),retire=(id,n=1)=>({op:"retire",id,destroyed:n?[0]:[]});
  const reg=(id,size=8,kind="defer",safe=true)=>[reserve(id,size,kind,safe),...(size?[init(id)]:[]),commit(id)];
  const cleanup=id=>[invoke(id),retire(id)];
  const one=(ops,capacity=32,maxRecords=4)=>({capacity,maxRecords,entry:"a",blocks:[{id:"a",ops,next:[]}]});
  let positives=0,negatives=0;
  const yes=(p,peak)=>{const r=verifyCleanupCFG(p);assert(r.highWater===peak,"peak");positives++};
  const no=(p,reason)=>{try{verifyCleanupCFG(p)}catch(e){assert(e.message===reason,`expected ${reason}, got ${e.message}`);negatives++;return}throw Error("accepted "+reason)};
  for(let i=1;i<=64;i++)for(let j=1;j<=64;j++){
    const peak=Math.ceil(i/8)*8+j;
    const ops=[...reg("x",i),...reg("y",j),{op:"suspend"},...cleanup("y"),...cleanup("x")];
    yes(one(ops,peak),peak);
    no(one(ops,peak-1),"capacity");
  }
  yes(one([reserve("x"),init("x"),{op:"rollback",id:"x",destroyed:[0]}]),8);
  yes(one([...reg("r",8,"recover"),{op:"skip",id:"r",route:"panic"},retire("r")]),8);
  yes(one([...reg("r",8,"recover"),{op:"invoke",id:"r",route:"selected_recover"},retire("r")]),8);
  yes({capacity:8,maxRecords:1,entry:"a",blocks:[{id:"a",ops:[],next:["b","exit"]},{id:"b",ops:[...reg("x"),...cleanup("x")],next:["a"]},{id:"exit",ops:[],next:[]}]},8);
  yes({capacity:8,maxRecords:1,entry:"a",blocks:[{id:"a",ops:[],next:["b","c"]},{id:"b",ops:[...reg("x"),...cleanup("x")],next:["d"]},{id:"c",ops:[],next:["d"]},{id:"d",ops:[],next:[]}]},8);
  no(one([{...reserve("x"),storage:"heap_box"}]),"storage");
  no(one([{...reserve("x"),storage:"gc_closure"}]),"storage");
  no(one([reserve("x"),commit("x")]),"partial commit");
  no(one([reserve("x"),init("x"),init("x")]),"init order");
  no(one([reserve("x"),init("x"),{op:"rollback",id:"x",destroyed:[]}]),"rollback order");
  no(one([...reg("x"),...reg("y"),invoke("x")]),"invoke order");
  no(one([...reg("x"),invoke("x"),invoke("x")]),"invoke order");
  no(one([...reg("x"),retire("x")]),"retire order");
  no(one([...reg("x"),{op:"skip",id:"x",route:"normal"}]),"skip");
  no(one([...reg("r",8,"recover"),{op:"invoke",id:"r",route:"panic"}]),"recover route");
  no(one([...reg("x",8,"defer",false),{op:"suspend"}]),"suspend");
  no(one([reserve("x"),{op:"suspend"}]),"suspend");
  no(one([...reg("x")]),"live terminal");
  no(one([...reg("x",0),...reg("y",0)],0,1),"reservation");
  no(one([{...reserve("x"),captures:[{offset:4,size:8,align:8,mode:"copy",suspendSafe:true}]}]),"capture layout");
  no(one([{op:"heap_allocate"}]),"unknown operation");
  no({capacity:16,maxRecords:2,entry:"a",blocks:[{id:"a",ops:[],next:["b","exit"]},{id:"b",ops:reg("x"),next:["a"]},{id:"exit",ops:[],next:[]}]},"incompatible join or accumulating loop");
  no({capacity:16,maxRecords:2,entry:"a",blocks:[{id:"a",ops:[],next:["b","c"]},{id:"b",ops:reg("x"),next:["d"]},{id:"c",ops:[],next:["d"]},{id:"d",ops:[],next:[]}]},"incompatible join or accumulating loop");
  return {positives,negatives};
}

console.log(JSON.stringify(testCleanupCFG()));
