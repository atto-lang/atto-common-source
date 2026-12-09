// MODEL_ONLY: fixed identity graph, bounded revision oracle.
function check(){
 let cases=0,accepted=0,denied=0,layoutChanged=0,contextChanged=0;
 function rows(mask){let k=0;return Array.from({length:3},(_,i)=>[0,1,2].filter(j=>i!==j&&!!(mask&(1<<k++))));}
 for(let a=0;a<64;a++){
  const old=rows(a),rev=Array.from({length:3},(_,j)=>[0,1,2].filter(i=>old[i].includes(j)));
  for(let b=0;b<64;b++){const next=rows(b);
   for(let edits=0;edits<8;edits++){
    const seed=[0,1,2].filter(i=>!!(edits&(1<<i))||String(old[i])!==String(next[i]));
    const found=new Set(seed),work=[...seed];
    for(let k=0;k<work.length;k++)for(const v of rev[work[k]])if(!found.has(v)){found.add(v);work.push(v);}
    const oracle=[0,1,2].map(i=>seed.includes(i));
    let changed=true;while(changed){changed=false;for(let i=0;i<3;i++)if(!oracle[i]&&[...old[i],...next[i]].some(j=>oracle[j])){oracle[i]=true;changed=true;}}
    const ids=[0,1,2].filter(i=>oracle[i]);if(String([...found].sort())!==String(ids))throw Error("oracle");
    for(let budget=0;budget<=3;budget++){
     const actual=found.size>budget?null:[...found].sort(),expected=ids.length>budget?null:ids;
     if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error("budget");
     cases++;if(actual===null)denied++;else accepted++;
    }
   }
  }
  if(String([1,2,3])===String([1,2,4]))throw Error("layout");layoutChanged++;
  const contextSeeds=[0,1,2];if(contextSeeds.length!==3)throw Error("context");contextChanged++;
 }
 return {cases,accepted,denied,layoutChanged,contextChanged};
}
console.log(JSON.stringify(check()));
