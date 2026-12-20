// MODEL_ONLY: stable identities and complete snapshot changes; bounded oracle.
function verify(){
 const graphs=[];
 for(let present=0;present<8;present++){
  const ids=[0,1,2].filter(i=>present&(1<<i));
  const pairs=ids.flatMap(i=>ids.filter(j=>i!==j).map(j=>[i,j]));
  for(let m=0;m<(1<<pairs.length);m++){
   const rows=[0,0,0];for(let k=0;k<pairs.length;k++)if(m&(1<<k))rows[pairs[k][0]]|=1<<pairs[k][1];
   graphs.push({present,rows});
  }
 }
 let cases=0,accepted=0,denied=0,retired=0,recheck=0,retained=0,layoutPairs=0;
 for(const old of graphs)for(const next of graphs){
  if(old.present!==next.present)layoutPairs++;
  const union=old.present|next.present;
  for(let change=0;change<8;change++)for(let ctx=0;ctx<2;ctx++){
   let seed=(old.present^next.present)|(change&old.present&next.present);
   if(ctx)seed=union;
   for(let i=0;i<3;i++)if((old.present&next.present&(1<<i))&&old.rows[i]!==next.rows[i])seed|=1<<i;
   const work=[];let seen=seed;
   for(let i=0;i<3;i++)if(seed&(1<<i))work.push(i);
   for(let k=0;k<work.length;k++)for(let i=0;i<3;i++)if((old.present&(1<<i))&&!(seen&(1<<i))&&(old.rows[i]&(1<<work[k]))){seen|=1<<i;work.push(i);}
   // Independent oracle closes over both forward graphs.
   let expected=seed;
   for(let pass=0;pass<3;pass++)for(let i=0;i<3;i++)if((union&(1<<i))&&((old.rows[i]|next.rows[i])&expected))expected|=1<<i;
   if(seen!==expected)throw Error("closure");
   const count=x=>[0,1,2].filter(i=>x&(1<<i)).length;
   const gone=old.present&~next.present, redo=seen&next.present;
   if((gone&~seen)||(redo&gone)||((seen&~next.present)!==gone))throw Error("partition");
   for(let budget=0;budget<=count(union);budget++){
    const actual=work.length>budget?null:[gone,redo];
    const oracle=count(expected)>budget?null:[gone,expected&next.present];
    if(JSON.stringify(actual)!==JSON.stringify(oracle))throw Error("budget");
    cases++;
    if(actual===null)denied++;else{accepted++;retired+=count(gone);recheck+=count(redo);retained+=count(next.present&~redo);}
   }
  }
 }
 return {graphs:graphs.length,layoutPairs,cases,accepted,denied,retired,recheck,retained};
}
console.log(JSON.stringify(verify()));
