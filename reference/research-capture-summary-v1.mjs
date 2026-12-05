// Research draft: Model finite transitive capability summaries and unknown calls
// Scala capture checking; complements existing typed captures and sends effects. Finite call graph only.
// Scope: host-only finite oracle. NOT guest/compiler/runtime evidence or a general proof.
// Run: node reference/research-capture-summary-v1.mjs
(function suite(){
 const check=(v,m)=>{if(!v)throw Error(m)};
 function infer(graph){const out=new Map(Object.entries(graph).map(([k,v])=>[k,new Set(v.direct)]));let changed=true;while(changed){changed=false;for(const [k,v] of Object.entries(graph))for(const c of v.calls){for(const x of out.get(c)??["UNKNOWN"]){if(!out.get(k).has(x)){out.get(k).add(x);changed=true;}}}}return out;}
 const allowed=(s,cap)=>!s.has("UNKNOWN")&&[...s].every(x=>cap.has(x));
 const g={a:{direct:["read"],calls:["b"]},b:{direct:["clock"],calls:["a"]},c:{direct:[],calls:["foreign"]},pure:{direct:[],calls:[]}};
 const s=infer(g);check(s.get("a").size===2&&s.get("b").has("read"),"SCC fixpoint");
 check(!allowed(s.get("a"),new Set(["read"])),"transitive effect cannot disappear");
 check(!allowed(s.get("c"),new Set(["read","clock"])),"unknown fail closed");
 check(allowed(s.get("pure"),new Set()),"pure allowed");
 check(allowed(s.get("b"),new Set(["read","clock"])),"authorized transitive effects");
})();
console.log("host model assertions passed");
