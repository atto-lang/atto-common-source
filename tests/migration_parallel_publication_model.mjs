// Bounded abstract completion-order/publication model. Not a compiler, worker pool or durable cache.
function admit_batch(expected, completed) {
  if (!Array.isArray(expected) || !Array.isArray(completed) ||
      !expected.length || expected.length>10000 || completed.length!==expected.length) throw Error('coverage');
  const ids=new Set(expected);
  if(ids.size!==expected.length||expected.some(id=>typeof id!=='string'||!/^[a-z0-9_-]{1,80}$/.test(id))) throw Error('invalid expected IDs');
  const byId=new Map();
  for(const row of completed) {
    if(!row||!ids.has(row.id)||byId.has(row.id)||!['ok','rejected'].includes(row.status)) throw Error('invalid completion');
    if(row.status==='ok') {
      if(typeof row.digest!=='string'||!/^[a-f0-9]{64}$/.test(row.digest)||row.diagnostic!==undefined) throw Error('invalid artifact');
    } else {
      if(typeof row.diagnostic!=='string'||!/^[A-Z][A-Z0-9_]{0,63}$/.test(row.diagnostic)||row.digest!==undefined) throw Error('invalid rejection');
    }
    byId.set(row.id,row);
  }
  const ordered=[...ids].sort().map(id=>byId.get(id));
  const rejected=ordered.filter(r=>r.status==='rejected');
  return rejected.length ? {published:false,artifacts:[],diagnostics:rejected.map(r=>[r.id,r.diagnostic])} :
    {published:true,artifacts:ordered.map(r=>[r.id,r.digest]),diagnostics:[]};
}

function* permutations(rows) {
  if(!rows.length){yield [];return;}
  for(let i=0;i<rows.length;i++) for(const tail of permutations(rows.filter((_,j)=>j!==i))) yield [rows[i],...tail];
}

function verify() {
  const ids=['a','b','c','d','e','f'];let checks=0;
  for(let mask=0;mask<64;mask++) {
    const rows=ids.map((id,i)=>mask&(1<<i)?{id,status:'rejected',diagnostic:'E_TYPE'}:{id,status:'ok',digest:String(i).repeat(64)});
    // Independent expected result from the original canonical input rows.
    // Do not use the implementation being tested to derive the oracle.
    const expected=JSON.stringify(mask===0 ?
      {published:true,artifacts:rows.map(r=>[r.id,r.digest]),diagnostics:[]} :
      {published:false,artifacts:[],diagnostics:rows.filter(r=>r.status==='rejected').map(r=>[r.id,r.diagnostic])});
    for(const schedule of permutations(rows)) {
      if(JSON.stringify(admit_batch(ids,schedule))!==expected)throw Error('schedule-dependent publication');
      checks++;
    }
    const result=admit_batch(ids,rows);
    if(result.published!==(mask===0)||result.artifacts.length!==(mask===0?6:0))throw Error('partial publication');
  }
  const rows=ids.map(id=>({id,status:'ok',digest:'a'.repeat(64)}));
  for(const bad of [rows.slice(1),[...rows.slice(1),rows[1]], [{...rows[0],status:'cancelled'},...rows.slice(1)],[{...rows[0],digest:'bad'},...rows.slice(1)]]) {
    let failed=false;try{admit_batch(ids,bad)}catch{failed=true}if(!failed)throw Error('invalid schedule admitted');
  }
  if(checks!==46080)throw Error('incomplete permutation census');
  return checks;
}
console.log(`completion order cases: ${verify()}`);
