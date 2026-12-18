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
// Supplemental portable scalar profile: one source per case, with no
// recursion or large per-function local arrays. The original source remains
// the authoritative identical-source gate. All byte inputs come from cases.
function boundedCore(unicode,zorde) {
  const marker='  if state == 0 then\n', end='\n  fi\n';
  const i=unicode.indexOf(marker), j=unicode.indexOf(end,i);
  assert.ok(i>=0 && j>i && unicode.endsWith('}\n'));
  const lead=unicode.slice(i+marker.length,j).replace(/^  /gm,'');
  const tail=unicode.slice(j+end.length,-2);
  assert.ok(lead.includes('octet == 237') && tail.includes('state == 7'));
  const split=[
    'fnc utf8_lead(int octet) -> int {',lead,'}',
    'fnc utf8_continue(int state, int octet) -> int {',tail.trimEnd(),'}',
    unicode.slice(0,i).trimEnd(),
    '  if state == 0 then return utf8_lead(octet); fi',
    '  return utf8_continue(state, octet);','}',zorde.trimEnd()
  ];
  return split.join('\n')+'\n';
}
function boundedGuests(unicode,zorde) {
  const original=guest(unicode+'\n'+zorde,false);
  const entry=original.indexOf('pub fnc main()');
  assert.ok(entry>=0);
  const assertions=original.slice(entry).split('\n').filter(x=>x.startsWith('  if '));
  assert.equal(assertions.length,cases.length+7);
  // Pack scan metrics into one integer: count*20 + (asciiBad?10:0) + state+1.
  // Count <= admitted byte length, state -1..7. The input fixtures use <=33
  // bytes; no overflow or recursion is needed. Decode before original finish.
  // Quotient is only defined on [0,800): the fixture count is <=33.
  // Avoid cross-backend differences in the type/result of '/'.
  const helpers=[
    'fnc scan_minor(int p) -> int { if p >= 140 then return 7; fi if p >= 120 then return 6; fi if p >= 100 then return 5; fi if p >= 80 then return 4; fi if p >= 60 then return 3; fi if p >= 40 then return 2; fi if p >= 20 then return 1; fi return 0; }',
    'fnc scan_quotient(int p) -> int { if p >= 640 then return 32 + scan_minor(p - 640); fi if p >= 480 then return 24 + scan_minor(p - 480); fi if p >= 320 then return 16 + scan_minor(p - 320); fi if p >= 160 then return 8 + scan_minor(p - 160); fi return scan_minor(p); }',
    'fnc scan_state(int packed) -> int { const low = packed - (scan_quotient(packed)) * 20; if low >= 10 then return low - 11; fi return low - 1; }',
    'fnc scan_ascii(int packed) -> bool { return packed - (scan_quotient(packed)) * 20 < 10; }',
    'fnc scan_encode(int count, int state, bool ascii_ok) -> int { if ascii_ok then return count * 20 + state + 1; fi return count * 20 + state + 11; }',
    'fnc scan_count(int count, int state) -> int { if state == 0 then return count + 1; fi return count; }',
    'fnc scan_step(int packed, int policy, int octet) -> int { const state = utf8_step(scan_state(packed), octet); return scan_encode(scan_count(scan_quotient(packed), state), state, scan_ascii(packed) && zorde_ascii_octet(policy, octet)); }',
    'fnc scan_four(int packed, int p, int a, int b, int c, int d) -> int { return scan_step(scan_step(scan_step(scan_step(packed,p,a),p,b),p,c),p,d); }'
  ];
  const core=boundedCore(unicode,zorde)+helpers.join('\n')+'\n';
  const output=[];
  function addCase(c,i,negative) {
    const {bytes,min,max,p,status}=c;
    assert.ok(bytes.length<=33,'bounded fixture exceeds proved scan domain');
    let packed='1';
    let j=0;
    const checkpoints=[];
    // Keep the existing <=32 byte fixtures byte-identical. For longer
    // admitted fixtures, bound syntactic nesting by materializing the first
    // 16-byte prefix once, without changing scan order or metrics.
    for(;j+4<=bytes.length;j+=4) {
      packed='scan_four('+[packed,p,...bytes.slice(j,j+4)].join(',')+')';
      if(bytes.length>32 && j+4===16) {
        checkpoints.push('  const packed_prefix = '+packed+';');
        packed='packed_prefix';
      }
    }
    for(;j<bytes.length;j++)packed='scan_step('+[packed,p,bytes[j]].join(',')+')';
    const expected=negative?(status+1)%8:status;
    const body=[
      'fnc case_test() -> int {',
      '  const pre = zorde_string_preflight('+[min,max,p,bytes.length,65536].join(',')+');',
      '  if pre != 0 then return pre; fi',
      ...checkpoints,
      '  const packed = '+packed+';',
      '  return zorde_string_finish('+[min,max,'scan_quotient(packed)','scan_state(packed)','scan_ascii(packed)'].join(', ')+');',
      '}',
      'pub fnc main() -> int { if case_test() != '+expected+' then return '+(i+1)+'; fi return 0; }'
    ].join('\n')+'\n';
    output.push({name:negative?'negative-control':'case-'+String(i).padStart(2,'0'),expected:negative?i+1:0,source:core+body});
  }
  cases.forEach((c,i)=>addCase(c,i,false));
  for(let i=cases.length;i<assertions.length;i++) {
    const body='pub fnc main() -> int {\n'+assertions[i]+'\n  return 0;\n}\n';
    output.push({name:'case-'+String(i).padStart(2,'0'),expected:0,source:core+body});
  }
  addCase(cases[0],0,true);
  assert.equal(output.length,48);
  assert.equal(new Set(output.map(x=>x.name)).size,48);
  return output;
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
} else if(process.env.ATTO_GUEST_BOUNDED_EMIT_DIR) {
  assert.ok(!process.env.ATTO_GUEST_COMPACT_EMIT_DIR && !process.env.ATTO_GUEST_EMIT_DIR,'choose exactly one emission profile');
  const dir=process.env.ATTO_GUEST_BOUNDED_EMIT_DIR;
  assert.ok(isAbsolute(dir),'absolute output directory required');
  const unicode=readFileSync(new URL('../stdlib/core/unicode.atto',import.meta.url),'utf8');
  const zorde=readFileSync(new URL('../stdlib/core/zorde.atto',import.meta.url),'utf8');
  const manifest=[];
  for(const {name,expected,source} of boundedGuests(unicode,zorde)) {
    writeFileSync(join(dir,name+'.atto'),source,{flag:'wx'});
    manifest.push({name,expected,sourceSha256:sha(source)});
  }
  const receipt={scope:'BOUNDED_SOURCE_EMITTED_ONLY',originalSha256:sha(guest(unicode+'\n'+zorde,false)),evidence:manifest};
  writeFileSync(join(dir,'manifest.json'),JSON.stringify(receipt)+'\n',{flag:'wx'});
  console.log(JSON.stringify({scope:receipt.scope,guests:manifest.length,originalSha256:receipt.originalSha256}));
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
    console.log(JSON.stringify({scope:'source-compiled import-free Wasm guest; not physical noalloc or bare-metal proof',compilerSha256:compilerSha,unicodeSha256:sha(unicode),zordeSha256:sha(zorde),assertions:cases.length+65,negativeControl:true,evidence}));
  } finally {rmSync(dir,{recursive:true,force:true});}
}
