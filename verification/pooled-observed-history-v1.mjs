// HOST_ONLY: actual JavaScript/Wasm host pool and ledger observation.
// One pool, two possible ledgers, two physical I/O owners, deterministic gates.
// Does not instrument the guest compiler, scheduler, OS cancellation, or image unloading.
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function observe(poolModule, ledgerModule) {
  const {IoBufferPool}=await import(pathToFileURL(resolve(poolModule)).href);
  const {RetirementLedger}=await import(pathToFileURL(resolve(ledgerModule)).href);
  const deferred=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release}};
  const root=await mkdtemp(join(tmpdir(),'atto-pool-trace-'));
  let cases=0,reads=0,snapshots=0,denied=0;
  const traces=[];
  try {
    await Promise.all([writeFile(join(root,'a'),Buffer.from([17])),writeFile(join(root,'b'),Buffer.from([42]))]);
    for(const mixed of [false,true])for(const reverse of [false,true])
      for(const faultMask of [0,1,2,3])for(const cancel of [0,1]){
        const pool=new IoBufferPool(2,8);
        const ledgers=[new RetirementLedger(4,16),new RetirementLedger(4,16)];
        const owner=[0,mixed?1:0], handlers=owner.map(i=>ledgers[i].beginHandler());
        const phase=['absent','absent'], liveHandlers=[true,true], retired=[false,false];
        let closed=false,released=false,ledgerClosed=false;
        const history=[];
        function sample(label){
          const outstanding=phase.filter(p=>p!=='absent'&&p!=='done').length;
          const expectedPool={capacity:2,available:2-outstanding,leased:outstanding,quarantined:0,closed,drained:closed&&outstanding===0};
          assert.deepEqual(pool.drainStatus(),expectedPool,label);
          assert.equal(pool.storageBytes(),released?0:16,label);
          const states=ledgers.map((l,i)=>{
            const work=phase.filter((p,j)=>owner[j]===i&&p!=='absent'&&p!=='done');
            const handlersCount=liveHandlers.filter((v,j)=>v&&owner[j]===i).length+work.filter(p=>p==='handler').length;
            const expected={handlers:handlersCount,io:work.filter(p=>p==='io').length,callbacks:work.filter(p=>p==='callback').length,closing:ledgerClosed,retired:retired[i]};
            assert.deepEqual(l.stats(),expected,label);
            assert.equal(l.ioBudget().used,8*work.length,label);
            return {...l.stats(),bytes:l.ioBudget().used};
          });
          history.push({label,pool:pool.drainStatus(),bytes:pool.storageBytes(),ledgers:states});
          snapshots++;
        }
        const gates=[deferred(),deferred()];
        const works=owner.map((i,j)=>{
          const w=pool.launch(ledgers[i],handlers[j],async buf=>{
            await gates[j].promise;
            const bytes=await readFile(join(root,j?'b':'a'));
            assert.equal(bytes.length,1);buf[0]=bytes[0];reads++;
          });
          phase[j]='io';sample('launch-'+j);return w;
        });
        pool.close();closed=true;ledgers.forEach(l=>l.close());ledgerClosed=true;
        handlers.forEach((h,j)=>{ledgers[owner[j]].finishHandler(h);liveHandlers[j]=false});
        sample('close');
        assert.equal(works[cancel].requestCancel(),true);
        assert.equal(works[cancel].requestCancel(),false);denied++;
        sample('cancel-intent');
        assert.equal(pool.releaseStorage(),false);denied++;
        const order=reverse?[1,0]:[0,1];
        for(const j of order){
          gates[j].release();await works[j].ready;phase[j]='callback';sample('ready-'+j);
          const entered=deferred(),hold=deferred(),fault=new Error('callback fault');
          // Attach rejection handler immediately; thrown callback is expected to unwind.
          const settling=works[j].settle(async (buf,outcome)=>{
            assert.equal(outcome.kind,'ok');assert.equal(buf[0],j?42:17);
            entered.release();await hold.promise;
            if(faultMask&(1<<j))throw fault;
          }).then(()=>({ok:true}),error=>({ok:false,error}));
          await entered.promise;phase[j]='handler';
          try{
            sample('callback-held-'+j);
            assert.equal(pool.releaseStorage(),false);denied++;
            assert.equal(pool.tryRetireAfterStorageRelease(ledgers[owner[j]]),false);denied++;
            assert.equal(ledgers[owner[j]].tryRetire(),false);denied++;
            await assert.rejects(works[j].settle(()=>{}),/execution stage/);denied++;
          }finally{hold.release()}
          const outcome=await settling;
          assert.equal(outcome.ok,!(faultMask&(1<<j)));
          if(!outcome.ok)assert.equal(outcome.error,fault);
          phase[j]='done';sample('settled-'+j);
        }
        assert.equal(pool.releaseStorage(),true);released=true;sample('released');
        assert.equal(pool.tryRetireAfterStorageRelease(ledgers[1]),false);denied++;
        assert.equal(pool.tryRetireAfterStorageRelease(ledgers[0]),!mixed);
        retired[0]=!mixed;if(mixed)denied++;
        sample('combined-retirement');
        ledgers.forEach((l,i)=>{assert.equal(l.tryRetire(),true);retired[i]=true});
        sample('explicit-retirement');
        traces.push({mixed,reverse,faultMask,cancel,history});cases++;
      }
  }finally{await rm(root,{recursive:true,force:true})}
  assert.deepEqual([cases,reads,snapshots,denied],[32,64,416,368]);
  return {cases,reads,snapshots,denied,traces};
}
if(process.argv.length!==4)throw Error('usage: node pooled-observed-history-v1.mjs pool.mjs ledger.mjs');
console.log(JSON.stringify(await observe(process.argv[2],process.argv[3])));
