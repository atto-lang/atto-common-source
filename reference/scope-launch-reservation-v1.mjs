// Abstract reservation and launch lifecycle; trusted failure/join witnesses assumed.
function verify(){
 // 0 reserved, 1 launching, 2 running, 3 body returned, 4 joined, 5 abandoned.
 // A launch claim is irrevocable until a trusted failure or join is observed.
 const N=3,initial={parents:[],phases:[],closed:false,pin:true};
 const queue=[initial],seen=new Set([JSON.stringify(initial)]);
 let attempts=0,accepted=0,rejected=0,release=0,mutants=[0,0,0,0];
 function settled(x){return x===4||x===5}
 function step(s,op,i,m=-1){
  const n=s.phases.length,x=s.phases[i],pending=s.parents.some((p,j)=>p===i&&!settled(s.phases[j]));
  if(op==="reserve"){
   if(!s.pin||s.closed||n===N||i< -1||i>=n||i>=0&&x!==2)return null;
   return {...s,parents:[...s.parents,i],phases:[...s.phases,0]};
  }
  if(op==="close")return s.pin&&!s.closed?{...s,closed:true}:null;
  if(op==="release")return s.pin&&s.closed&&s.phases.every(v=>settled(v)||(m===0&&v===3)||(m===1&&v===1))?{...s,pin:false}:null;
  if(i<0||i>=n)return null;
  let next;
  if(op==="claim"&&x===0&&(!s.closed||m===2))next=1;
  if(op==="started"&&x===1)next=2;
  if(op==="failed"&&x===1)next=5;
  if(op==="abandon"&&(x===0||m===3&&x===1))next=5;
  if(op==="return"&&x===2)next=3;
  if(op==="join"&&x===3&&!pending)next=4;
  if(next===undefined)return null;
  const phases=s.phases.slice();phases[i]=next;return {...s,phases};
 }
 function oracle(s,op,i){
  const n=s.phases.length,phase=s.phases[i];
  switch(op){
   case "reserve":return s.pin&&!s.closed&&n<N&&(i===-1||i>=0&&i<n&&phase===2);
   case "close":return !s.closed&&s.pin;
   case "release":return s.pin&&s.closed&&s.phases.filter(x=>x===4||x===5).length===n;
   case "claim":return phase===0&&!s.closed;
   case "started":case "failed":return phase===1;
   case "abandon":return phase===0;
   case "return":return phase===2;
   case "join":return phase===3&&s.parents.every((p,j)=>p!==i||s.phases[j]>=4);
   default:return false;
  }
 }
 function invariant(s){
  if(s.parents.length!==s.phases.length||s.phases.length>N)return false;
  if(!s.pin&&(!s.closed||!s.phases.every(settled)))return false;
  for(let i=0;i<s.parents.length;i++){
   const p=s.parents[i];if(p< -1||p>=i)return false;
   if(p>=0&&(s.phases[p]===0||s.phases[p]===1||s.phases[p]===5))return false;
   if(s.phases[i]===4&&s.parents.some((v,j)=>v===i&&!settled(s.phases[j])))return false;
  }
  return true;
 }
 const ops=[["reserve",-1],["close",-1],["release",-1]];
 for(let i=0;i<N;i++)for(let op of ["reserve","claim","started","failed","abandon","return","join"])ops.push([op,i]);
 for(let k=0;k<queue.length;k++){
  let s=queue[k];for(const [op,i] of ops){
   attempts++;let n=step(s,op,i),ok=oracle(s,op,i);if(!!n!==ok)throw Error("oracle");
   if(!n){rejected++;for(let m=0;m<4;m++)if(step(s,op,i,m))mutants[m]++;continue}
   accepted++;if(!invariant(n))throw Error("invariant");if(op==="release")release++;
   const key=JSON.stringify(n);if(!seen.has(key)){seen.add(key);queue.push(n)}
  }
 }
 if(!release||mutants.some(x=>!x))throw Error("controls");
 return {states:seen.size,attempts,accepted,rejected,release,mutants};
}
console.log(JSON.stringify(verify()));
