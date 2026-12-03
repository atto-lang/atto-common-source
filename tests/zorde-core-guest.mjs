// Exact source-to-Wasm guest gate for the shared Zorde scalar primitives.
// Explicit compiler path required. No compiler simulation, no host-only pass.
// Corpus: atto-spec #465 a860b83955154ee1e9b55b17e762485e55a5efb1
// Fixture blob: 4c4d1d22f24ed28b7206ca25731e1fef07d8c8da
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdtempSync, rmSync, realpathSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join, isAbsolute} from 'node:path';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';

const cases = [
  {
    "bytes": [],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 5
  },
  {
    "bytes": [
      97
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 5
  },
  {
    "bytes": [
      97,
      98
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      104,
      101,
      121
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      102,
      111,
      117,
      114
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 6
  },
  {
    "bytes": [
      195,
      169,
      240,
      159,
      152,
      128
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      240,
      159,
      152,
      128,
      240,
      159,
      152,
      128,
      240,
      159,
      152,
      128
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      240,
      159,
      135,
      181,
      240,
      159,
      135,
      170
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      101,
      204,
      129
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      195,
      169
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 5
  },
  {
    "bytes": [
      239,
      187,
      191,
      97
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      97,
      98
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 5
  },
  {
    "bytes": [
      97,
      98,
      99
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 0
  },
  {
    "bytes": [
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 6
  },
  {
    "bytes": [
      65,
      122
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 0
  },
  {
    "bytes": [
      65,
      95
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 7
  },
  {
    "bytes": [
      65,
      49
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 7
  },
  {
    "bytes": [
      65,
      195,
      169
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 7
  },
  {
    "bytes": [
      239,
      188,
      161,
      98
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 7
  },
  {
    "bytes": [
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 0
  },
  {
    "bytes": [
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97,
      97
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 6
  },
  {
    "bytes": [
      192,
      175
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      192,
      175
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      192,
      175
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 4
  },
  {
    "bytes": [
      237,
      160,
      128
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      237,
      160,
      128
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      237,
      160,
      128
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 4
  },
  {
    "bytes": [
      244,
      144,
      128,
      128
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      244,
      144,
      128,
      128
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      244,
      144,
      128,
      128
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 4
  },
  {
    "bytes": [
      240,
      159
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      240,
      159
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      240,
      159
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 4
  },
  {
    "bytes": [
      128
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      128
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      128
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 4
  },
  {
    "bytes": [
      255
    ],
    "min": 2,
    "max": 3,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      255
    ],
    "min": 3,
    "max": 32,
    "p": 0,
    "status": 4
  },
  {
    "bytes": [
      255
    ],
    "min": 2,
    "max": 20,
    "p": 1,
    "status": 4
  }
];
const sha = x => createHash('sha256').update(x).digest('hex');
function guest(core, negativeControl) {
  const out = [core, 'fnc scalar_increment(int state) -> int { if state == 0 then return 1; fi return 0; }'];
  for (const [i,c] of cases.entries()) {
    const {bytes,min,max,p,status}=c;
    out.push('fnc case_'+i+'() -> int {');
    out.push('  const pre = zorde_string_preflight('+[min,max,p,bytes.length,65536].join(',')+');');
    out.push('  if pre != 0 then return pre; fi');
    out.push('  const state0 = 0;');
    const terms=['0'], ascii=['true'];
    for (const [j,b] of bytes.entries()) {
      out.push('  const state'+(j+1)+' = utf8_step(state'+j+', '+b+');');
      terms.push('scalar_increment(state'+(j+1)+')');
      ascii.push('zorde_ascii_octet('+p+', '+b+')');
    }
    out.push('  return zorde_string_finish('+[min,max,terms.join(' + '),'state'+bytes.length,ascii.join(' && ')].join(', ')+');','}');
  }
  out.push('pub fnc main() -> int {');
  for (const [i,c] of cases.entries()) {
    const expected=negativeControl && i===0 ? (c.status+1)%8 : c.status;
    out.push('  if case_'+i+'() != '+expected+' then return '+(i+1)+'; fi');
  }
  const checks=[
    ['zorde_string_preflight(0,65537,1,65536,65536)',0],
    ['zorde_string_preflight(0,65537,1,65537,65536)',3],
    ['zorde_string_preflight(2,1,4,65537,65536)',1],
    ['zorde_string_preflight(0,4,4,65537,65536)',2],
    ['zorde_string_preflight(0,4,6,0,65536)',2],
    ['utf8_step(-1,65)',-1],
    ['utf8_step(0,256)',-1],
  ];
  for(const [i,[expr,expected]] of checks.entries())
    out.push('  if '+expr+' != '+expected+' then return '+(cases.length+i+1)+'; fi');
  out.push('  return 0;','}');
  return out.join('\n')+'\n';
}
// Supplemental bounded source profile. Do not substitute it for the
// pinned original corpus. Uniform runs use a real byte-by-byte recursive scan;
// all other cases retain the original expressions. Group the entry checks
// without changing their first-failure indices.
function compactGuest(core, negativeControl) {
  const original=guest(core, negativeControl);
  const start=original.indexOf('fnc case_0()');
  const main=original.indexOf('pub fnc main()');
  assert.ok(start>=0 && main>start);
  const prefix=original.slice(0,start);
  const lines=[prefix.trimEnd(),
    'fnc compact_count(int n, int state, int octet) -> int { if n == 0 then return 0; fi const next = utf8_step(state, octet); return scalar_increment(next) + compact_count(n - 1, next, octet); }',
    'fnc compact_state(int n, int state, int octet) -> int { if n == 0 then return state; fi return compact_state(n - 1, utf8_step(state, octet), octet); }',
    'fnc compact_ascii(int n, int p, int octet) -> bool { if n == 0 then return true; fi return zorde_ascii_octet(p, octet) && compact_ascii(n - 1, p, octet); }'];
  let rewritten=0;
  for(const [i,c] of cases.entries()) {
    const begin=original.indexOf('fnc case_'+i+'()',start);
    const end=i+1<cases.length?original.indexOf('fnc case_'+(i+1)+'()',begin):main;
    assert.ok(begin>=start && end>begin);
    const {bytes,min,max,p}=c;
    if(bytes.length>=16 && bytes.every(b=>b===bytes[0])) {
      const n=bytes.length, b=bytes[0];
      lines.push('fnc case_'+i+'() -> int {',
        '  const pre = zorde_string_preflight('+[min,max,p,n,65536].join(',')+');',
        '  if pre != 0 then return pre; fi',
        '  return zorde_string_finish('+[min,max,'compact_count('+n+',0,'+b+')','compact_state('+n+',0,'+b+')','compact_ascii('+n+','+p+','+b+')'].join(', ')+');','}');
      rewritten++;
    } else lines.push(original.slice(begin,end).trimEnd());
  }
  assert.equal(rewritten,4);
  const assertions=original.slice(main).split('\n').filter(line=>line.startsWith('  if '));
  assert.equal(assertions.length,cases.length+7);
  const groups=[];
  for(let i=0;i<assertions.length;i+=8) {
    const name='compact_group_'+groups.length;
    groups.push(name);
    lines.push('fnc '+name+'() -> int {',...assertions.slice(i,i+8),'  return 0;','}');
  }
  lines.push('pub fnc main() -> int {');
  for(const [i,name] of groups.entries()) {
    lines.push('  const group'+i+' = '+name+'();','  if group'+i+' != 0 then return group'+i+'; fi');
  }
  lines.push('  return 0;','}');
  return lines.join('\n')+'\n';
}
function compile(compiler, input, output) {
  const run=spawnSync(compiler,[input,'-o',output],{timeout:120000,maxBuffer:2**20,encoding:'utf8'});
  if(run.error || run.status!==0) throw Error('Compiler did not produce a qualified guest: '+String(run.error??run.stderr).slice(0,4096));
  return readFileSync(output);
}
function execute(bytes) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:bytes});
    const timeout=setTimeout(()=>{worker.terminate();reject(Error('guest timeout'));},10000);
    const done=()=>{clearTimeout(timeout);worker.terminate();};
    worker.once('message',value=>{done();resolve(value);});
    worker.once('error',error=>{done();reject(error);});
    worker.once('exit',code=>{clearTimeout(timeout);reject(Error('guest worker exited before result: '+code));});
  });
}
if(!isMainThread) {
  const module=new WebAssembly.Module(workerData);
  assert.deepEqual(WebAssembly.Module.imports(module),[]);
  const instance=new WebAssembly.Instance(module,{});
  assert.equal(typeof instance.exports.main,'function');
  const result=instance.exports.main();
  assert.equal(typeof result,'bigint');
  parentPort.postMessage(result);
} else if(process.env.ATTO_GUEST_COMPACT_EMIT_DIR) {
  assert.ok(!process.env.ATTO_GUEST_EMIT_DIR,'choose exactly one emission profile');
  const dir=process.env.ATTO_GUEST_COMPACT_EMIT_DIR;
  assert.ok(isAbsolute(dir),'absolute output directory required');
  const core=readFileSync(new URL('../stdlib/core/unicode.atto',import.meta.url),'utf8')+'\n'+readFileSync(new URL('../stdlib/core/zorde.atto',import.meta.url),'utf8');
  const evidence=[];
  for(const negative of [false,true]) {
    const name=negative?'negative-control':'positive';
    const source=compactGuest(core,negative);
    writeFileSync(join(dir,name+'.atto'),source,{flag:'wx'});
    evidence.push({name,sourceSha256:sha(source)});
  }
  console.log(JSON.stringify({scope:'COMPACT_SOURCE_EMITTED_ONLY',evidence}));
} else if(process.env.ATTO_GUEST_EMIT_DIR) {
  // Emit identical source for independently implemented compilers.
  // This mode MUST NOT be reported as compiler or guest execution.
  const dir=process.env.ATTO_GUEST_EMIT_DIR;
  if(!isAbsolute(dir))throw Error('absolute output directory required');
  const unicode=readFileSync(new URL('../stdlib/core/unicode.atto',import.meta.url),'utf8');
  const zorde=readFileSync(new URL('../stdlib/core/zorde.atto',import.meta.url),'utf8');
  const evidence=[];
  for(const negative of [false,true]){
    const name=negative?'negative-control':'positive';
    const source=guest(unicode+'\n'+zorde,negative);
    writeFileSync(join(dir,name+'.atto'),source,{flag:'wx'});
    evidence.push({name,sourceSha256:sha(source)});
  }
  console.log(JSON.stringify({scope:'SOURCE_EMITTED_ONLY',evidence}));
} else {
  const arg=process.env.ATTOC;
  if(!arg || !isAbsolute(arg)) throw Error('NOT_EXECUTED: set ATTOC to an absolute path to an independently built attoc');
  const compiler=realpathSync(arg);
  const unicode=readFileSync(new URL('../stdlib/core/unicode.atto',import.meta.url),'utf8');
  const zorde=readFileSync(new URL('../stdlib/core/zorde.atto',import.meta.url),'utf8');
  const core=unicode+'\n'+zorde;
  const compilerSha=sha(readFileSync(compiler));
  const dir=mkdtempSync(join(tmpdir(),'atto-zorde-guest-'));
  try {
    const evidence=[];
    for(const negative of [false,true]) {
      const name=negative?'negative-control':'positive';
      const input=join(dir,name+'.atto'),output=join(dir,name+'.wasm');
      const text=guest(core,negative);
      writeFileSync(input,text,{flag:'wx'});
      const artifact=compile(compiler,input,output);
      const result=await execute(artifact);
      assert.equal(result,negative?1n:0n);
      evidence.push({name,sourceSha256:sha(text),guestSha256:sha(artifact),result:String(result)});
    }
    assert.equal(sha(readFileSync(compiler)),compilerSha,'compiler changed during qualification');
    console.log(JSON.stringify({scope:'source-compiled import-free Wasm guest; not physical noalloc or bare-metal proof',compilerSha256:compilerSha,unicodeSha256:sha(unicode),zordeSha256:sha(zorde),assertions:cases.length+7,negativeControl:true,evidence}));
  } finally {rmSync(dir,{recursive:true,force:true});}
}
