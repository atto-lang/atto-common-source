// Bounded abstract serialized transition model; not typed compiler or allocator refinement.
function verify(){
 const modes=['correct','consume_early','duplicate_owner','publish_failed','reclaim_pinned','over_budget','admit_draining','forget_drop'];
 const make=()=>({source:1,stage:0,live:0,drain:0,pins:0,drops:0});
 const initial={open:1,items:[make(),make()]},weights=[1,2],budget=2;
 const used=s=>s.items.reduce((a,x,i)=>a+(x.stage+x.live)*weights[i],0);
 const inv=s=>{
   if(used(s)>budget)return 'budget';
   for(const x of s.items){
     if(x.source+x.live+x.drops!==1)return 'ownership';
     if(x.stage&&(!x.source||x.live||!s.open))return 'unpublished staging';
     if(x.pins&&!x.live)return 'pinned reclamation';
     if(x.drain&&!x.live)return 'draining';
     if(!s.open&&x.live&&(!x.drain||!x.pins))return 'stop drain';
     if(x.drops>1)return 'duplicate drop';
   }
   return null;
 };
 function step(s,op,i,m){
   const t={open:s.open,items:s.items.map(x=>({...x}))},x=t.items[i];
   const reclaim=a=>{a.live=0;a.drain=0;if(m!=='forget_drop')a.drops++;};
   switch(op){
    case 'stage':
     if(!s.open||!x.source||x.stage||x.live||x.drops||(m!=='over_budget'&&used(s)+weights[i]>budget))return null;
     x.stage=1;if(m==='consume_early')x.source=0;break;
    case 'commit':
     if(!s.open||!x.stage)return null;x.stage=0;x.live=1;if(m!=='duplicate_owner')x.source=0;break;
    case 'abort':
     if(!x.stage)return null;x.stage=0;if(m==='publish_failed')x.live=1;break;
    case 'stop':
     if(!s.open)return null;t.open=0;
     for(const a of t.items){a.stage=0;if(a.live){a.drain=1;if(!a.pins||m==='reclaim_pinned')reclaim(a)}}break;
    case 'acquire':
     if(!s.open||!x.live||x.pins===2||(x.drain&&m!=='admit_draining'))return null;
     x.pins++;break;
    case 'release':
     if(!x.pins)return null;x.pins--;if(!x.pins&&x.drain)reclaim(x);break;
    case 'destroy':
     if(!s.open||!x.live||x.drain)return null;x.drain=1;if(!x.pins)reclaim(x);break;
    default:throw Error('op');
   }
   return t;
 }
 const ops=['stage','commit','abort','stop','acquire','release','destroy'];
 const results={};
 for(const m of modes){
   const queue=[{s:initial,path:[]}],seen=new Set();let transitions=0,bad=null;
   for(let j=0;j<queue.length;j++){
     const {s,path}=queue[j],key=JSON.stringify(s);if(seen.has(key))continue;seen.add(key);
     const violation=inv(s);if(violation){bad={violation,path,s};break}
     for(const op of ops)for(let i=0;i<(op==='stop'?1:2);i++){
       const t=step(s,op,i,m);if(!t)continue;transitions++;
       if(op==='acquire'&&s.items[i].drain){bad={violation:'late admission',path:[...path,[op,i]],s:t};break}
       queue.push({s:t,path:[...path,[op,i]]});
     }
     if(bad)break;
   }
   results[m]={states:seen.size,transitions,counterexample:bad};
 }
 if(results.correct.counterexample||modes.slice(1).some(m=>!results[m].counterexample))throw Error('missing mutation');
 return results;
}
console.log(JSON.stringify(verify()));
