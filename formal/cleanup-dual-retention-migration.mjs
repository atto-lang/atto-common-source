// SOURCE_FREE_MODEL_ONLY: one frame, two physical carriers, two independently retained kinds, bounded generations and issuance serials. Serialized abstract transitions; trusted scheduler authenticates claims. No actual concurrency, allocator or compiler proof.
function migrationModel(mutation="none"){
 const clone=s=>JSON.parse(JSON.stringify(s)),key=s=>JSON.stringify(s);
 // One logical frame, two authorized physical carriers, two independent
 // obligation kinds. 0 free, 1 parked, 2 bound carrier A, 3 bound carrier B.
 // Model caps each generation and per-kind issuance serial at two.
 const initial={phase:0,generation:0,serial:[0,0],live:[0,0],payload:0};
 const states=[initial],seen=new Set([key(initial)]);let accepted=0,denied=0,retirements=0,handoffs=0;
 const actions=[];
 for(let carrier=2;carrier<=3;carrier++){
  for(const op of ["begin","park","claim","retire"])for(let gen=1;gen<=2;gen++)actions.push({op,carrier,gen});
  for(const op of ["retain","release"])for(let gen=1;gen<=2;gen++)for(let kind=0;kind<2;kind++)for(let serial=1;serial<=2;serial++)actions.push({op,carrier,gen,kind,serial});
 }
 const check=(s,t,a)=>{
   if(t.live.some((v,i)=>v<0||v>t.serial[i])||t.generation<0||t.generation>2||t.serial.some(v=>v>2))throw Error("identity range");
   if(t.phase===0&&(t.live.some(Boolean)||t.payload!==0))throw Error("retired retained frame");
   if(t.phase!==0&&t.payload!==t.generation)throw Error("payload corruption");
   if(a.op==="park"||a.op==="claim"){
     if(key(t.live)!==key(s.live)||key(t.serial)!==key(s.serial)||t.generation!==s.generation||t.payload!==s.payload)throw Error("handoff changed retained identity");
   }
   if(a.op==="release"){
     if(s.phase!==a.carrier||s.generation!==a.gen||s.live[a.kind]!==a.serial)throw Error("unauthorized release");
     if(t.live[1-a.kind]!==s.live[1-a.kind]||t.live[a.kind]!==0)throw Error("sibling obligation lost");
   }
   if(a.op==="retire"&&s.live.some(Boolean))throw Error("retired retained frame");
 };
 for(let i=0;i<states.length;i++){
  const s=states[i];
  for(const a of actions){
   const t=clone(s),bound=s.phase===a.carrier,gen=s.generation===a.gen;let ok=false;
   switch(a.op){
    case "begin": if(s.phase===0&&s.generation<2&&a.gen===s.generation+1){t.phase=a.carrier;t.generation=a.gen;t.payload=a.gen;t.serial=[0,0];ok=true;}break;
    case "park":if(bound&&gen){t.phase=1;ok=true;}break;
    case "claim":if(s.phase===1&&gen){t.phase=a.carrier;if(mutation==="lose_pin")t.live[0]=0;ok=true;handoffs++;}break;
    case "retain":if(bound&&gen&&!s.live[a.kind]&&s.serial[a.kind]<2&&a.serial===s.serial[a.kind]+1){t.serial[a.kind]=a.serial;t.live[a.kind]=a.serial;ok=true;}break;
    case "release":if((bound||mutation==="foreign_release")&&(gen||mutation==="ignore_generation")&&s.live[a.kind]===a.serial){t.live[a.kind]=0;if(mutation==="clear_both")t.live[1-a.kind]=0;ok=true;}break;
    case "retire":if(bound&&gen&&(!s.live.some(Boolean)||mutation==="early_retire")){t.phase=0;t.payload=0;ok=true;retirements++;}break;
   }
   if(!ok){denied++;continue;}
   accepted++;check(s,t,a);const k=key(t);if(!seen.has(k)){seen.add(k);states.push(t);}
  }
 }
 return {states:seen.size,accepted,denied,retirements,handoffs};
}

function testMigration(){
 const baseline=migrationModel(),mutations={};for(const m of ["lose_pin","foreign_release","ignore_generation","clear_both","early_retire"]){try{migrationModel(m)}catch(e){mutations[m]=e.message;continue}throw Error("undetected "+m)}
 return {baseline,mutations};
}
console.log(JSON.stringify(testMigration()));
