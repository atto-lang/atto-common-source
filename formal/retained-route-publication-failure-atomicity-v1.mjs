// MODEL_ONLY: bounded retained registry (four slots), five physical identities, two leases.
// Serialized publication and admission; allocation failure is an abstract injected event.
// Physical retirement is deliberately unsupported. No liveness or Java memory-model proof.
function verifyPublicationAtomicity(){
 const init={active:1,closed:false,rows:[{id:0,phase:"active",pins:0}],leases:[0,0]};
 const ops=[["close"],["retire",1],["retire",2],["retire",3],["retire",4]];
 for(let i=0;i<2;i++)ops.push(["acquire",i],["release",i]);
 for(let expected=0;expected<=5;expected++)for(let id=0;id<5;id++)for(let fail=0;fail<2;fail++)ops.push(["publish",expected,id,fail]);
 function step(s,a,mut){const n=JSON.parse(JSON.stringify(s)),[op,e,id,fail]=a;
  if(op==="publish"){
   if(s.closed||s.active!==e&&mut!=="staleEpoch"||s.rows.length===4&&mut!=="exceedCap"||s.rows.some(x=>x.id===id)&&mut!=="reuseIdentity")return {n,ok:false};
   if(fail){if(mut==="partialFailure")n.rows[s.active-1].phase="draining";return {n,ok:false};}
   n.rows.push({id,phase:"active",pins:0});n.rows[s.active-1].phase="draining";n.active=n.rows.length;return {n,ok:true};
  }
  if(op==="acquire"){if(s.closed||s.leases[e])return {n,ok:false};n.leases[e]=s.active;n.rows[s.active-1].pins++;return {n,ok:true};}
  if(op==="release"){if(!s.leases[e]){if(mut==="doubleRelease"){n.rows[s.active-1].pins--;return {n,ok:true};}return {n,ok:false};}n.rows[s.leases[e]-1].pins--;n.leases[e]=0;return {n,ok:true};}
  if(op==="close"){if(s.closed)return {n,ok:false};n.closed=true;n.rows[s.active-1].phase="draining";return {n,ok:true};}
  if(op==="retire"){if(mut==="retireOnTrafficDrain"&&s.rows[e-1]?.phase==="draining"&&!s.rows[e-1].pins){n.rows.splice(e-1,1);return {n,ok:true};}return {n,ok:false};}
  throw Error("unknown op");
 }
 function bad(s,a,n,ok){const [op,e,id,fail]=a;
  if(!ok&&JSON.stringify(s)!==JSON.stringify(n))return "denied operation mutated state";
  if(op==="publish"&&ok&&(s.closed||e!==s.active||fail||s.rows.length>=4||s.rows.some(x=>x.id===id)))return "invalid publication accepted";
  if(op==="retire"&&ok)return "retirement without physical certificate";
  if(n.rows.length>4||n.active!==n.rows.length)return "registry capacity or active identity";
  if(new Set(n.rows.map(x=>x.id)).size!==n.rows.length)return "physical identity reused";
  for(let i=0;i<n.rows.length;i++){const row=n.rows[i],pins=n.leases.filter(x=>x===i+1).length;
   if(row.pins!==pins)return "pin conservation";
   if(row.phase!==(i+1===n.active&&!n.closed?"active":"draining"))return "phase invariant";
   if(i<s.rows.length&&row.id!==s.rows[i].id)return "retained identity changed";
  }return "";
 }
 function explore(mut=""){const q=[{s:init,t:[]}],seen=new Set([JSON.stringify(init)]);let attempts=0,accepted=0;for(let k=0;k<q.length;k++){const {s,t}=q[k];for(const a of ops){attempts++;const {n,ok}=step(s,a,mut);if(ok)accepted++;const why=bad(s,a,n,ok);if(why)return {why,trace:[...t,a]};const key=JSON.stringify(n);if(!seen.has(key)){seen.add(key);q.push({s:n,t:[...t,a]});}}}return {states:seen.size,attempts,accepted,denied:attempts-accepted};}
 const baseline=explore();if(baseline.why)throw Error(JSON.stringify(baseline));const mutations={};for(const m of ["partialFailure","staleEpoch","exceedCap","reuseIdentity","doubleRelease","retireOnTrafficDrain"]){mutations[m]=explore(m);if(!mutations[m].why)throw Error("undetected "+m);}return {baseline,mutations};
}
console.log(JSON.stringify(verifyPublicationAtomicity()));
