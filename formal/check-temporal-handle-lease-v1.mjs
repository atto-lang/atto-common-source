// Bounded sequential transition reference, not production allocator or compiler proof.
const verify = function verify(){
  const MAX=2, initial={epoch:1,gen:0,heap:"open",obj:"vacant",next:0,leases:[],drops:0,allocs:0};
  const clone=s=>JSON.parse(JSON.stringify(s));
  const assert=(p,m)=>{if(!p)throw Error(m)};
  const key=s=>JSON.stringify(s);
  const handle=(s)=>({owner:1,epoch:s.epoch,gen:s.gen});
  const valid=(s,h,auth)=>auth&&h.owner===1&&h.epoch===s.epoch&&h.gen===s.gen&&s.gen>0;
  function settle(s){
    if(s.obj==="draining"&&s.leases.length===0){s.obj="vacant";s.drops++}
    if(s.heap==="closing"&&s.obj==="vacant")s.heap="retired";
    return s;
  }
  function step(s,a){
    const n=clone(s);
    switch(a.op){
      case "alloc":
        if(s.heap!=="open"||s.obj!=="vacant"||s.gen===MAX)return null;
        n.gen++;n.obj="live";n.next=0;n.allocs++;return n;
      case "acquire":
        if(!valid(s,a.h,a.auth)||s.heap!=="open"||s.obj!=="live"||s.next===MAX)return null;
        if(s.leases.some(l=>l.mode==="write"||a.mode==="write"))return null;
        n.leases.push({id:++n.next,mode:a.mode});return n;
      case "release":
        if(!valid(s,a.h,a.auth)||!s.leases.some(l=>l.id===a.id&&l.mode===a.mode))return null;
        n.leases=n.leases.filter(l=>l.id!==a.id);return settle(n);
      case "destroy":
        if(!valid(s,a.h,a.auth)||s.heap!=="open"||s.obj!=="live")return null;
        n.obj="draining";return settle(n);
      case "stop":
        if(s.heap!=="open")return null;
        n.heap="closing";if(n.obj==="live")n.obj="draining";return settle(n);
      case "restart":
        if(s.heap!=="retired"||s.epoch===MAX)return null;
        n.epoch++;n.gen=0;n.next=0;n.heap="open";return n;
      default: throw Error("unknown operation");
    }
  }
  function access(s,a){
    return !!(valid(s,a.h,a.auth)&&s.leases.some(l=>l.id===a.id&&l.mode===a.mode)&&(!a.write||a.mode==="write"));
  }
  const seen=new Map([[key(initial),initial]]), todo=[initial];
  const count={states:0,transitions:0,acquireChecks:0,releaseChecks:0,accessChecks:0,staleRejects:0,drainingAccesses:0,dropTransitions:0,restarts:0,exhaustedRejects:0,writeConflictRejects:0,foreignRejects:0};
  const all=[];
  for(const owner of [1,2])for(let epoch=0;epoch<=MAX;epoch++)for(let gen=0;gen<=MAX;gen++)all.push({owner,epoch,gen});
  while(todo.length){
    const s=todo.pop();count.states++;
    assert(s.allocs-s.drops===(s.obj==="vacant"?0:1),"exact drop accounting");
    assert(s.leases.length===0||s.obj!=="vacant","live lease on free allocation");
    assert(s.heap!=="retired"||(s.obj==="vacant"&&s.leases.length===0),"retired heap with live storage");
    assert(s.leases.filter(l=>l.mode==="write").length===0||s.leases.length===1,"exclusive writer");
    assert(new Set(s.leases.map(l=>l.id)).size===s.leases.length,"lease uniqueness");
    const before=key(s);
    const enqueue=(a,n)=>{
      if(!n)return;
      count.transitions++;
      assert(n.drops>=s.drops&&n.drops<=s.drops+1,"drop monotonicity");
      if(n.drops>s.drops){count.dropTransitions++;assert(n.leases.length===0&&n.obj==="vacant","premature reclaim")}
      if(a.op==="restart"){count.restarts++;assert(n.epoch>s.epoch&&n.gen===0,"epoch monotonicity")}
      if(a.op==="alloc")assert(n.gen>s.gen,"generation monotonicity");
      if(a.op==="acquire")assert(n.next>s.next,"lease monotonicity");
      const k=key(n);if(!seen.has(k)){seen.set(k,n);todo.push(n)}
    };
    // Oracle: independently enumerate the currently authorized lease tuples.
    const authorized=new Set(s.leases.map(l=>JSON.stringify([1,s.epoch,s.gen,l.id,l.mode])));
    const liveIdentity=s.obj==="live"&&s.heap==="open"?JSON.stringify([1,s.epoch,s.gen]):null;
    for(const h of all)for(const auth of [false,true]){
      const identity=JSON.stringify([h.owner,h.epoch,h.gen]);
      for(const mode of ["read","write"]){
        const a={op:"acquire",h,auth,mode};
        const n=step(s,a);count.acquireChecks++;
        const compatible=mode==="read"?s.leases.every(l=>l.mode==="read"):s.leases.length===0;
        const expected=auth&&identity===liveIdentity&&s.next<MAX&&compatible;
        assert(!!n===expected,"acquire oracle mismatch");
        if(!n&&auth&&identity!==liveIdentity)count.staleRejects++;
        if(!n&&auth&&h.owner===2)count.foreignRejects++;
        if(!n&&auth&&identity===liveIdentity&&!compatible)count.writeConflictRejects++;
        if(!n&&auth&&identity===liveIdentity&&s.next===MAX)count.exhaustedRejects++;
        enqueue(a,n);
        for(let id=0;id<=MAX;id++){
          const r={op:"release",h,auth,mode,id};
          const legal=auth&&authorized.has(JSON.stringify([h.owner,h.epoch,h.gen,id,mode]));
          const released=step(s,r);count.releaseChecks++;
          assert(!!released===legal,"release oracle mismatch");
          if(released){assert(!access(released,{...r,write:false}),"released lease still usable");enqueue(r,released)}
          for(const write of [false,true]){
            count.accessChecks++;
            const permitted=access(s,{...r,write});
            assert(permitted===(legal&&(!write||mode==="write")),"access oracle mismatch");
            if(permitted&&s.obj==="draining")count.drainingAccesses++;
          }
        }
      }
      const d={op:"destroy",h,auth}, n=step(s,d);
      assert(!!n===(auth&&identity===liveIdentity),"destroy oracle mismatch");enqueue(d,n);
    }
    for(const op of ["alloc","stop","restart"]){
      const a={op},n=step(s,a);enqueue(a,n);
      if(op==="alloc"&&s.gen===MAX)assert(n===null,"generation wrap");
      if(op==="restart"&&s.epoch===MAX)assert(n===null,"epoch wrap");
    }
    // Rejection must leave the input untouched; each successor has its own copy.
    assert(key(s)===before,"input state mutated");
  }
  for(const k of ["restarts","dropTransitions","exhaustedRejects","writeConflictRejects","foreignRejects","drainingAccesses"])assert(count[k]>0,"missing coverage "+k);
  // Negative controls: removing provenance, generation, or lease guard must admit a counterexample.
  const old={owner:1,epoch:1,gen:1}, replacement={owner:1,epoch:1,gen:2};
  assert(old.gen!==replacement.gen&&old.owner===replacement.owner&&old.epoch===replacement.epoch,"generation control");
  const wrong={...replacement,owner:2};
  assert(wrong.gen===replacement.gen&&wrong.epoch===replacement.epoch&&wrong.owner!==replacement.owner,"cross-owner control");
  const s={...initial,gen:1,obj:"live",allocs:1};
  const acquired=step(s,{op:"acquire",h:handle(s),auth:true,mode:"read"});
  const draining=step(acquired,{op:"destroy",h:handle(s),auth:true});
  assert(draining.obj==="draining"&&draining.leases.length===1&&draining.drops===0,"validate/free race control");
  const released=step(draining,{op:"release",h:handle(s),auth:true,mode:"read",id:1});
  assert(released.obj==="vacant"&&released.drops===1,"final release must reclaim");
  const recycled=step(released,{op:"alloc"});
  assert(!step(recycled,{op:"acquire",h:old,auth:true,mode:"read"}),"ABA control");
  return count;
};
console.log(JSON.stringify(verify()));

// Guard removal must produce the named counterexample; unexpected failures are not passes.
const mutations = [
  [
    "owner",
    "h.owner===1&&",
    "",
    "acquire oracle mismatch"
  ],
  [
    "epoch",
    "h.epoch===s.epoch&&",
    "",
    "acquire oracle mismatch"
  ],
  [
    "generation",
    "h.gen===s.gen&&",
    "",
    "acquire oracle mismatch"
  ],
  [
    "authentication",
    "auth&&h.owner===1",
    "h.owner===1",
    "acquire oracle mismatch"
  ],
  [
    "lease compatibility",
    "if(s.leases.some(l=>l.mode===\"write\"||a.mode===\"write\"))return null;",
    "",
    "acquire oracle mismatch"
  ],
  [
    "premature reclaim",
    "s.obj===\"draining\"&&s.leases.length===0",
    "s.obj===\"draining\"",
    "premature reclaim"
  ],
  [
    "read lease write",
    "&&(!a.write||a.mode===\"write\")",
    "",
    "access oracle mismatch"
  ],
  [
    "lease release identity",
    "l.id===a.id&&l.mode===a.mode",
    "l.mode===a.mode",
    "release oracle mismatch"
  ],
  [
    "new loan during draining",
    "s.heap!==\"open\"||s.obj!==\"live\"||s.next===MAX",
    "s.heap===\"retired\"||s.obj===\"vacant\"||s.next===MAX",
    "acquire oracle mismatch"
  ]
];
const source = verify.toString();
const killed = [];
for (const [name, from, to, expected] of mutations) {
  if (!source.includes(from)) throw Error("missing mutation target: " + name);
  const mutant = new Function("return (" + source.replace(from, to) + ")();");
  try { mutant(); throw Error("survived mutation: " + name); }
  catch (e) { if (e.message !== expected) throw Error(name + ": unexpected failure: " + e.message); killed.push(name); }
}
console.log(JSON.stringify({mutantsKilled:killed.length, names:killed}));
