// Independent finite dimension-preserving reverse-closure oracle; not production compiler refinement.
function verifyDimensionClosure() {
  // 3 nodes, six directed non-self edges, each absent/interface/body.
  // A changed summary propagates its dimension along matching edges only.
  // This deliberately assumes dimension-preserving propagation.
  const edges=[[0,1],[0,2],[1,0],[1,2],[2,0],[2,1]];
  const stats={graphs:0,cases:0,mutants:{wrongDimension:0,directOnly:0,wrongDirection:0},checks:0};
  for(let g=0;g<729;g++){
    let n=g;const es=edges.map(([a,b])=>{const d=n%3;n=Math.floor(n/3);return [a,b,d];}).filter(e=>e[2]);
    const oracle=Array.from({length:6},(_,i)=>Array.from({length:6},(_,j)=>i===j));
    for(const [owner,target,d] of es)oracle[2*target+d-1][2*owner+d-1]=true;
    for(let k=0;k<6;k++)for(let i=0;i<6;i++)for(let j=0;j<6;j++)oracle[i][j] ||= oracle[i][k]&&oracle[k][j];
    const walk=(seed,mode)=>{
      let seen=seed,queue=Array.from({length:6},(_,i)=>i).filter(i=>seed&(1<<i));
      for(let j=0;j<queue.length;j++){const u=queue[j];if(mode==="directOnly"&&!(seed&(1<<u)))continue;
        for(const [owner,target,d] of es){const from=mode==="wrongDirection"?owner:target,to=mode==="wrongDirection"?target:owner;
          if(from!==Math.floor(u/2)||(mode!=="wrongDimension"&&d-1!==u%2))continue;
          const v=2*to+(mode==="wrongDimension"?u%2:d-1);
          if(!(seen&(1<<v))){seen|=1<<v;queue.push(v);}
        }
      }return seen;
    };
    for(let seed=0;seed<64;seed++){
      let want=0;for(let i=0;i<6;i++)if(seed&(1<<i))for(let j=0;j<6;j++)if(oracle[i][j])want|=1<<j;
      const got=walk(seed,"");if(got!==want)throw Error("closure");
      if((got&seed)!==seed||walk(got,"")!==got)throw Error("closure law");
      stats.checks+=3;
      for(const m of Object.keys(stats.mutants))if(walk(seed,m)!==want)stats.mutants[m]++;
      stats.cases++;
    }
    stats.graphs++;
  }
  if(stats.cases!==46656||Object.values(stats.mutants).some(v=>!v))throw Error("inventory or mutant");
  return stats;
}
console.log(JSON.stringify(verifyDimensionClosure()));
