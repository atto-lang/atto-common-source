// Bounded abstract host transition system, not actual compiler/guest qualification.
function verify(){
 const children=i=>i<3?(3<<(2*i+1)):0;
 const key=q=>[q.s,q.b,q.j,+q.pin,+q.sealed].join("/");
 function inv(q){
  if((q.b&q.s)!==q.b||(q.j&q.b)!==q.j)return false;
  if((q.s&1)&&!q.sealed)return false;
  for(let i=1;i<7;i++)if((q.s&(1<<i))&&!(q.s&(1<<((i-1)>>1))))return false;
  for(let i=0;i<3;i++)if((q.j&(1<<i))&&(q.s&children(i))!==(q.j&children(i)))return false;
  return q.pin||(q.sealed&&q.s===q.j);
 }
 const initial={s:0,b:0,j:0,pin:true,sealed:false},queue=[initial],seen=new Set([key(initial)]);
 let transitions=0,release=0,bodyMutants=0,leftOnlyMutants=0,unsealedMutants=0;
 function push(q){transitions++;if(!inv(q))throw Error("inductive invariant");const k=key(q);if(!seen.has(k)){if(seen.size>=1000000)throw Error("state budget");seen.add(k);queue.push(q)}}
 for(let index=0;index<queue.length;index++){
  let q=queue[index];
  if(q.pin&&!q.sealed){push({...q,s:1,sealed:true});push({...q,sealed:true});if(!inv({...q,pin:false}))unsealedMutants++}
  for(let i=0;i<7;i++){
   const bit=1<<i,parent=i?1<<((i-1)>>1):0;
   if(i&&q.pin&&(q.s&parent)&&!(q.b&parent)&&!(q.s&bit))push({...q,s:q.s|bit});
   if((q.s&bit)&&!(q.b&bit))push({...q,b:q.b|bit});
   if((q.b&bit)&&!(q.j&bit)){
    if((q.s&children(i))===(q.j&children(i)))push({...q,j:q.j|bit});
    if(i<3){const left=1<<(2*i+1);if((q.s&left)===(q.j&left)&&!inv({...q,j:q.j|bit}))leftOnlyMutants++}
   }
  }
  if(q.pin&&q.sealed&&((q.j&1)||!q.s)){push({...q,pin:false});release++}
  if(q.pin&&(q.b&1)&&!inv({...q,pin:false}))bodyMutants++;
  push({...q}); // cancellation preserves join and pin facts
 }
 if(!release||!bodyMutants||!leftOnlyMutants||!unsealedMutants)throw Error("missing coverage");
 return {states:seen.size,transitions,release,bodyMutants,leftOnlyMutants,unsealedMutants};
}
console.log(JSON.stringify(verify()));
