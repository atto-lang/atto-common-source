// Abstract bounded dynamic forest model; no native scheduler claim.
function explore(){
 const N=5;
 // phases: running=0, body returned=1, joined=2; IDs never reused.
 const root={parent:[],phase:[],closed:false,pin:true,cancel:false};
 const key=q=>JSON.stringify(q);
 const queue=[root],seen=new Set([key(root)]);
 let attempts=0,admitted=0,denied=0,mutants=[0,0,0,0],releases=0;
 function check(q){
  if(q.phase.length!==q.parent.length||q.phase.length>N||q.cancel&&!q.closed)return false;
  for(let i=0;i<q.phase.length;i++){
   if(q.parent[i]>=i||q.parent[i]<-1)return false;
   if(q.phase[i]===2&&q.parent.some((p,j)=>p===i&&q.phase[j]!==2))return false;
  }
  return q.pin||(q.closed&&q.phase.every(x=>x===2));
 }
 function apply(q,op,i=-1,mut=-1){
  const n=q.phase.length;
  if(op==="spawn"){
   if(!q.pin||n>=N||i>=n||i< -1||q.closed&&mut!==0||i>=0&&q.phase[i]!==0&&mut!==1)return null;
   return {...q,parent:[...q.parent,i],phase:[...q.phase,0]};
  }
  if(op==="return"&&i>=0&&i<n&&q.phase[i]===0){let phase=q.phase.slice();phase[i]=1;return {...q,phase}}
  if(op==="join"&&i>=0&&i<n&&q.phase[i]===1&&(mut===2||!q.parent.some((p,j)=>p===i&&q.phase[j]!==2))){let phase=q.phase.slice();phase[i]=2;return {...q,phase}}
  if(op==="close"&&q.pin&&!q.closed)return {...q,closed:true};
  if(op==="cancel"&&q.pin&&!q.cancel)return {...q,closed:true,cancel:true};
  if(op==="release"&&q.pin&&q.closed&&q.phase.every(x=>mut===3?x>=1:x===2))return {...q,pin:false};
  return null;
 }
 // Independent eligibility oracle; use explicit child and active counts.
 function allowed(q,op,i){
  const n=q.phase.length,live=q.phase.filter(x=>x<2).length;
  if(op==="spawn")return q.pin&&!q.closed&&n<N&&(i===-1||i>=0&&i<n&&q.phase[i]===0);
  if(op==="return")return i>=0&&i<n&&q.phase[i]===0;
  if(op==="join"){
   let pending=0;for(let j=0;j<n;j++)if(q.parent[j]===i&&q.phase[j]<2)pending++;
   return i>=0&&i<n&&q.phase[i]===1&&pending===0;
  }
  if(op==="close")return q.pin&&!q.closed;
  if(op==="cancel")return q.pin&&!q.cancel;
  return op==="release"&&q.pin&&q.closed&&live===0;
 }
 for(let k=0;k<queue.length;k++){
  let q=queue[k];
  const ops=[["close",-1],["cancel",-1],["release",-1],["spawn",-1]];
  for(let i=0;i<N;i++)for(let op of ["spawn","return","join"])ops.push([op,i]);
  for(let [op,i] of ops){
   attempts++;const next=apply(q,op,i);const ok=allowed(q,op,i);
   if(!!next!==ok)throw Error("oracle mismatch");
   for(let m=0;m<4;m++)if(!ok&&apply(q,op,i,m))mutants[m]++;
   if(!next){denied++;continue}
   admitted++;if(!check(next))throw Error("invariant");if(op==="release")releases++;
   let id=key(next);if(!seen.has(id)){if(seen.size>=1000000)throw Error("state budget");seen.add(id);queue.push(next)}
  }
 }
 if(!releases||mutants.some(x=>!x))throw Error("missing controls");
 return {states:seen.size,attempts,admitted,denied,releases,mutants};
}
console.log(JSON.stringify(explore()));
