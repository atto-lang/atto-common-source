// Finite host model only; not authenticated compiler facts or guest evidence.
function summarize(nodes, mutation="none", limit=100000) {
 const UNKNOWN=8, n=nodes.length;
 if(n<1||n>64||!Number.isSafeInteger(limit)||limit<0||limit>1000000)throw Error("budget");
 let work=0;
 const out=nodes.map(node=>{
   if(!Number.isInteger(node.direct)||node.direct<0||node.direct>7||!Array.isArray(node.calls)||node.calls.length>64)throw Error("invalid node");
   return node.direct;
 });
 let changed=true;
 while(changed){
   changed=false;
   for(let i=0;i<n;i++){
     let next=out[i];
     for(const j of nodes[i].calls){
       if(++work>limit)throw Error("budget");
       if(!Number.isSafeInteger(j)||j<0||j>=n){if(mutation!=="drop-unknown")next|=UNKNOWN;continue;}
       if(mutation==="ignore-self"&&j===i)continue;
       next|=mutation==="direct-only"?nodes[j].direct:out[j];
     }
     if(next!==out[i]){out[i]=next;changed=true;}
   }
 }
 return out;
}
function expected(nodes,root){
 const reachable=new Set([root]), pending=[root];
 let mask=0;
 while(pending.length){
   const i=pending.pop();
   if(i<0||i>=nodes.length){mask|=8;continue;}
   mask|=nodes[i].direct;
   for(const j of nodes[i].calls)if(!reachable.has(j)){reachable.add(j);pending.push(j);}
 }
 return mask;
}
function admit(summary,granted,mutation="none"){
 return (mutation==="grant-unknown"||(summary&8)===0)&&((summary&7)&~granted)===0;
}
function boundedSuite(){
 let roots=0,admissions=0,positive=0,negative=0,unknown=0;
 const detected={"drop-unknown":0,"direct-only":0,"grant-unknown":0};
 for(let edges=0;edges<512;edges++)for(let direct=0;direct<64;direct++)for(let missing=0;missing<8;missing++){
   const nodes=Array.from({length:3},(_,i)=>({direct:(direct>>(2*i))&3,calls:[...Array.from({length:3},(_,j)=>j).filter(j=>edges&(1<<(3*i+j))),...(missing&(1<<i)?[3]:[])]}));
   const actual=summarize(nodes),badA=summarize(nodes,"drop-unknown"),badB=summarize(nodes,"direct-only");
   for(let i=0;i<3;i++){
     const want=expected(nodes,i);
     if(actual[i]!==want)throw Error("summary mismatch");
     roots++;if(want&8)unknown++;
     if(badA[i]!==want)detected["drop-unknown"]++;
     if(badB[i]!==want)detected["direct-only"]++;
     for(let grant=0;grant<8;grant++){
       const oracle=!(want&8)&&[1,2,4].every(bit=>!(want&bit)||!!(grant&bit));
       if(admit(actual[i],grant)!==oracle)throw Error("admission mismatch");
       if(oracle)positive++;else negative++;admissions++;
       if(admit(actual[i],grant,"grant-unknown")!==oracle)detected["grant-unknown"]++;
     }
   }
 }
 // third bit exercised independently
 if(summarize([{direct:4,calls:[1]},{direct:1,calls:[]}])[0]!==5||admit(5,1))throw Error("third bit");
 let budgetRejected=false;
 try{summarize([{direct:1,calls:[0]}],"none",0);}catch(e){budgetRejected=e.message==="budget";}
 if(!budgetRejected||Object.values(detected).some(x=>x===0))throw Error("vacuous controls");
 return {roots,admissions,positive,negative,unknown,detected,budgetRejected};
}
console.log(JSON.stringify(boundedSuite()));
