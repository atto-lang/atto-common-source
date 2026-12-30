// Abstract four-unit scheduler: not real compiler concurrency or a durable transaction implementation.
function run_schedule(deps, order, cancel_at, stale_at) {
  const done=new Set(), revision=2;
  let cancelled=false, published='old', rejected=0;
  for(let i=0;i<order.length;i++) {
    if(i===cancel_at)cancelled=true;
    const id=order[i], received_revision=i===stale_at?1:revision;
    if(cancelled||received_revision!==revision||done.has(id)||!deps[id].every(d=>done.has(d))) {
      rejected++; continue;
    }
    done.add(id);
  }
  if(cancel_at===order.length)cancelled=true;
  if(!cancelled&&done.size===deps.length&&rejected===0)published='candidate';
  return {published,completed:[...done].sort((a,b)=>a-b),rejected};
}

function verify() {
  const edges=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]], orders=[];
  for(let a=0;a<4;a++)for(let b=0;b<4;b++)for(let c=0;c<4;c++)for(let d=0;d<4;d++)if(new Set([a,b,c,d]).size===4)orders.push([a,b,c,d]);
  let checks=0;
  for(let mask=0;mask<64;mask++){
    const deps=Array.from({length:4},()=>[]), active=edges.filter((_,i)=>mask&(1<<i));
    for(const [a,b] of active)deps[b].push(a);
    for(const order of orders){
      const topological=active.every(([a,b])=>order.indexOf(a)<order.indexOf(b));
      for(const cancel_at of [-1,0,1,2,3,4])for(const stale_at of [-1,0,1,2,3]){
        const result=run_schedule(deps,order,cancel_at,stale_at);
        const publish=topological&&cancel_at===-1&&stale_at===-1;
        if((result.published==='candidate')!==publish)throw Error('publication mismatch');
        if(active.some(([a,b])=>result.completed.includes(b)&&!result.completed.includes(a)))throw Error('dependency closure');
        checks++;
      }
    }
  }
  if(checks!==46080)throw Error('incomplete schedule census');
  return checks;
}
console.log(`dependency schedule cases: ${verify()}`);
