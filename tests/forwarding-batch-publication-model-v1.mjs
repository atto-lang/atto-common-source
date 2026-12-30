// Bounded two-site atomic batch publication model; trusted immutable scalar IR snapshots only.
// Not production MIR, concurrency, unbounded revision arithmetic or a mechanized theorem.
function run(){
 const assert=(x,m)=>{if(!x)throw Error(m)};
 const initial=Object.freeze({revision:0,sites:Object.freeze(["w0","w1"])});
 const proposal=(revision,site,expected,replacement)=>Object.freeze({revision,site,expected,replacement});
 function publish(s,batch,defect=""){
   if(batch.length<1||batch.length>2)return s;
   const seen=new Set();const next=[...s.sites];
   for(const p of batch){
     const valid=(defect==="omitRevision"||p.revision===s.revision)&&Number.isInteger(p.site)&&p.site>=0&&p.site<2&&
       (defect==="allowDuplicate"||!seen.has(p.site))&&p.expected===s.sites[p.site]&&
       p.replacement==="leaf"+p.site&&p.expected==="w"+p.site;
     if(!valid)return defect==="partialCommit"&&seen.size?Object.freeze({revision:s.revision+1,sites:Object.freeze(next)}):s;
     seen.add(p.site);next[p.site]=p.replacement;
   }
   return Object.freeze({revision:s.revision+(defect==="omitIncrement"?0:1),sites:Object.freeze(next)});
 }
 const proposals=[];
 for(let revision=0;revision<=2;revision++)for(let site=0;site<2;site++)for(const expected of ["w"+site,"leaf"+site])for(const replacement of ["leaf"+site,"wrong"])
   proposals.push(proposal(revision,site,expected,replacement));
 const batches=[[],...proposals.map(p=>[p])];
 for(const p of proposals)for(const q of proposals)batches.push([p,q]);
 const states=[];
 for(let revision=0;revision<=2;revision++)for(let mask=0;mask<4;mask++)states.push(Object.freeze({revision,sites:Object.freeze([0,1].map(i=>(mask&(1<<i)?"leaf":"w")+i))}));
 let cases=0,accepted=0,rejected=0;const mutants={omitRevision:0,allowDuplicate:0,partialCommit:0,omitIncrement:0};
 for(const s of states)for(const batch of batches){
   const before=JSON.stringify(s);
   const valid=batch.length>0&&batch.length<=2&&new Set(batch.map(p=>p.site)).size===batch.length&&batch.every(p=>p.revision===s.revision&&p.expected===s.sites[p.site]&&p.expected==="w"+p.site&&p.replacement==="leaf"+p.site);
   const out=publish(s,batch);
   assert(JSON.stringify(s)===before,"input mutation");
   if(valid){accepted++;assert(out!==s&&out.revision===s.revision+1,"publication revision");for(let i=0;i<2;i++)assert(out.sites[i]===(batch.some(p=>p.site===i)?"leaf"+i:s.sites[i]),"site mismatch");assert(publish(out,batch)===out,"replay");}
   else{rejected++;assert(out===s,"non-atomic rejection");}
   for(const d of Object.keys(mutants))if(JSON.stringify(publish(s,batch,d))!==JSON.stringify(out))mutants[d]++;
   cases++;
 }
 // Two independently prepared proposals, then publish a first disjoint change.
 const p=proposal(0,0,"w0","leaf0"),q=proposal(0,1,"w1","leaf1");
 const first=publish(initial,[p]);
 assert(publish(first,[q])===first,"stale disjoint proposal accepted");
 const refreshed=publish(first,[proposal(1,1,"w1","leaf1")]);
 assert(refreshed.revision===2&&refreshed.sites.every((s,i)=>s==="leaf"+i),"fresh disjoint proposal rejected");
 assert(Object.values(mutants).every(x=>x>0),"undetected mutation");
 return {cases,accepted,rejected,mutants,sequenceControls:2};
}
console.log(JSON.stringify(run()));
