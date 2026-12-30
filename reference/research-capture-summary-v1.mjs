// Research draft: Model finite transitive capability summaries and unknown calls
// Scala capture checking; complements existing typed captures and sends effects. Finite call graph only.
// Scope: host-only finite oracle. NOT guest/compiler/runtime evidence or a general proof.
// Run: node reference/research-capture-summary-v1.mjs
// Wave 2: stronger finite model and regression assertions; not guest evidence.
(function suite(){
 const check=(x,m)=>{if(!x)throw Error(m)};
 function infer(g){const out=new Map([...g].map(([k,v])=>[k,new Set(v.direct)]));let changed=true;while(changed){changed=false;for(const [k,v] of g)for(const c of v.calls)for(const x of out.get(c)??["UNKNOWN"])if(!out.get(k).has(x)){out.get(k).add(x);changed=true;}}return out;}
 // Independent graph-reachability oracle: all reachable direct effects, including unresolved callees.
 function oracle(g,root){const todo=[root],seen=new Set(),out=new Set();while(todo.length){const n=todo.pop();if(seen.has(n))continue;seen.add(n);const v=g.get(n);if(!v){out.add("UNKNOWN");continue;}for(const e of v.direct)out.add(e);todo.push(...v.calls);}return out;}
 const key=s=>[...s].sort().join(",");let checked=0;
 for(let mask=0;mask<512;mask++)for(let effects=0;effects<8;effects++){const g=new Map();for(let i=0;i<3;i++){const calls=[];for(let j=0;j<3;j++)if(mask&(1<<(i*3+j)))calls.push(j);if(i===2)calls.push("ffi");g.set(i,{direct:effects&(1<<i)?["cap"+i]:[],calls});}const s=infer(g);for(let i=0;i<3;i++){check(key(s.get(i))===key(oracle(g,i)),"fixpoint vs reachability");checked++;}}
 check(checked===12288,"coverage");
 const allowed=(s,cap)=>!s.has("UNKNOWN")&&[...s].every(x=>cap.has(x));check(!allowed(new Set(["UNKNOWN"]),new Set(["UNKNOWN"])),"unknown cannot be granted by name");
})();
console.log("host model assertions passed");
