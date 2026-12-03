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
    ["utf8_destination_width(4,0,128512)",4],
    ["utf8_destination_width(3,0,128512)",-1],
    ["utf8_destination_width(4294967296,4294967295,65)",1],
    ["utf8_destination_width(4294967296,4294967295,233)",-1],
    ["utf8_destination_width(4,0,55296)",-1],
    ["utf8_destination_width(0,0,0)",-1],
    ["utf8_destination_width(4,-1,65)",-1],
    ["utf8_destination_width(4294967297,0,65)",-1],
    ["utf8_cursor_probe(0,0)",0],
    ["utf8_cursor_probe(1,0)",1],
    ["utf8_cursor_probe(4294967296,4294967296)",0],
    ["utf8_cursor_probe(4294967297,0)",-1],
    ["utf8_cursor_probe(2,-1)",-1],
    ["utf8_cursor_width(1,0,65)",1],
    ["utf8_cursor_width(1,0,194)",-1],
    ["utf8_cursor_width(4,0,240)",4],
    ["utf8_cursor_width(4,0,192)",-1],
    ["utf8_cursor_width(0,0,65)",-1],
    ["utf8_cursor_advance(4294967296,4294967292,4,244,143,191,191)",4294967296],
    ["utf8_cursor_advance(3,0,4,244,143,191,191)",-1],
    ["utf8_cursor_advance(4,0,4,244,144,128,128)",-1],
    ["utf8_cursor_advance(2,0,1,65,0,-1,-1)",-1],
    ["utf8_cursor_advance(2,1,1,65,-1,-1,-1)",2],
    ["utf8_cursor_advance(0,0,1,65,-1,-1,-1)",-1],
    ["utf8_view_extent(4294967296,4294967292,4,3,1)",true],
    ["utf8_view_extent(4294967296,4294967292,4,4,0)",true],
    ["utf8_view_extent(4294967296,4294967292,4,4,1)",false],
    ["utf8_view_extent(4294967296,4294967293,4,0,1)",false],
    ["utf8_view_extent(4294967297,0,0,0,0)",false],
    ["utf8_scalar_width(0)",1],
    ["utf8_scalar_width(127)",1],
    ["utf8_scalar_width(128)",2],
    ["utf8_scalar_width(2047)",2],
    ["utf8_scalar_width(2048)",3],
    ["utf8_scalar_width(55296)",-1],
    ["utf8_scalar_width(57343)",-1],
    ["utf8_scalar_width(65536)",4],
    ["utf8_scalar_width(1114111)",4],
    ["utf8_scalar_width(1114112)",-1],
    ["utf8_scalar_octet(233,0)",195],
    ["utf8_scalar_octet(233,1)",169],
    ["utf8_scalar_octet(128512,0)",240],
    ["utf8_scalar_octet(128512,1)",159],
    ["utf8_scalar_octet(128512,2)",152],
    ["utf8_scalar_octet(128512,3)",128],
    ["utf8_scalar_octet(128512,4)",-1],
    ["utf8_scalar_decode(1,0,-1,-1,-1)",0],
    ["utf8_scalar_decode(2,195,169,-1,-1)",233],
    ["utf8_scalar_decode(3,239,187,191,-1)",65279],
    ["utf8_scalar_decode(4,240,159,152,128)",128512],
    ["utf8_scalar_decode(4,244,143,191,191)",1114111],
    ["utf8_scalar_decode(4,244,144,128,128)",-1],
    ["utf8_scalar_decode(3,237,160,128,-1)",-1],
    ["utf8_scalar_decode(3,224,159,191,-1)",-1],
    ["utf8_scalar_decode(2,193,191,-1,-1)",-1],
    ["utf8_scalar_decode(2,194,128,0,-1)",-1],
    ["utf8_scalar_decode(1,65,-1,-1,0)",-1],
    ["utf8_scalar_decode(4,240,159,152,-1)",-1],
  ];
  for(const [i,[expr,expected]] of checks.entries())
    out.push('  if '+expr+' != '+expected+' then return '+(cases.length+i+1)+'; fi');
  out.push('  return 0;','}');
  return out.join('\n')+'\n';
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
    console.log(JSON.stringify({scope:'source-compiled import-free Wasm guest; not physical noalloc or bare-metal proof',compilerSha256:compilerSha,unicodeSha256:sha(unicode),zordeSha256:sha(zorde),assertions:cases.length+65,negativeControl:true,evidence}));
  } finally {rmSync(dir,{recursive:true,force:true});}
}
