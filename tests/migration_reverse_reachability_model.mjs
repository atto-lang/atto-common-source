// Independent three-node abstract graph model, not the QueryEngine implementation.
// Run: node tests/migration_reverse_reachability_model.mjs
function reverse_worklist(edges, changed) {
  const seen = new Set(changed), queue = [...changed];
  for (let i=0;i<queue.length;i++) {
    for (const [dependent,dependency] of edges) {
      if (dependency === queue[i] && !seen.has(dependent)) {
        seen.add(dependent); queue.push(dependent);
      }
    }
  }
  return [...seen].sort((a,b)=>a-b);
}

function closure_oracle(edges, changed) {
  const reach = Array.from({length:3},(_,i)=>Array.from({length:3},(_,j)=>i===j));
  for(const [a,b] of edges) reach[a][b]=true;
  for(let k=0;k<3;k++) for(let i=0;i<3;i++) for(let j=0;j<3;j++)
    reach[i][j] ||= reach[i][k] && reach[k][j];
  return [0,1,2].filter(i=>changed.some(j=>reach[i][j]));
}

function exhaustive_check() {
  let count=0;
  for(let graph=0;graph<512;graph++) {
    const edges=[];
    for(let a=0;a<3;a++) for(let b=0;b<3;b++) if(graph & (1<<(3*a+b))) edges.push([a,b]);
    for(let mask=0;mask<8;mask++) {
      const changed=[0,1,2].filter(i=>mask & (1<<i));
      const expected=closure_oracle(edges,changed);
      const actual=reverse_worklist(edges,changed);
      if(JSON.stringify(expected)!==JSON.stringify(actual)) throw Error(`mismatch ${graph}/${mask}`);
      count++;
    }
  }
  // Detect an implementation that invalidates direct dependents only.
  const edges=[[0,1],[1,2]], changed=[2];
  const direct=[1,2];
  if(JSON.stringify(direct)===JSON.stringify(closure_oracle(edges,changed))) throw Error('mutant survived');
  if(count!==4096)throw Error('incomplete graph census');
  return count;
}
console.log(`bounded graph cases: ${exhaustive_check()}`);
