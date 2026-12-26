import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';

// Host-only oracle; key and restart anchors are trusted provisioned inputs.
const domain=Buffer.from('atto.auth.cert.v1\0','ascii');
const fields=['issuer','tenant','generation','cursor','revision','issued','expires','coverage'];
const MAX=(1n<<64n)-1n;
const u64=n=>typeof n==='bigint'&&n>=0n&&n<=MAX;
const key=Buffer.alloc(32,0x42), oldKey=Buffer.alloc(32,0x24);
function encode(c){
  if(!fields.every(k=>u64(c[k])))throw new RangeError('u64');
  const b=Buffer.alloc(domain.length+64);domain.copy(b);
  fields.forEach((k,i)=>b.writeBigUInt64BE(c[k],domain.length+8*i));return b;
}
const sign=(k,b)=>createHmac('sha256',k).update(b).digest();
function eligible(state,bytes,tag,now){
  // Clock uncertainty is sticky until authoritative recovery.
  if(!u64(now)||!state.clockTrusted||now<state.lastNow){state.ready=false;return false;}
  state.lastNow=now;
  if(!state.ready||!state.snapshotComplete||!state.restartAnchored||!Buffer.isBuffer(bytes)||bytes.length!==domain.length+64||!Buffer.isBuffer(tag)||tag.length!==32)return false;
  const b=Buffer.from(bytes),t=Buffer.from(tag);
  if(!b.subarray(0,domain.length).equals(domain)||!timingSafeEqual(sign(state.key,b),t))return false;
  const c=Object.fromEntries(fields.map((k,i)=>[k,b.readBigUInt64BE(domain.length+8*i)]));
  return c.issuer===state.issuer&&c.tenant===state.tenant&&c.generation===state.generation&&c.cursor===state.cursor&&c.revision===state.revision&&c.coverage===15n&&c.issued>=state.minIssued&&c.issued<=now&&now<c.expires&&c.expires-c.issued<=state.maxTtl;
}
const initial=()=>({issuer:1n,tenant:2n,generation:3n,cursor:4n,revision:5n,key,ready:true,snapshotComplete:true,restartAnchored:true,clockTrusted:true,lastNow:10n,minIssued:10n,maxTtl:5n});
const cert={issuer:1n,tenant:2n,generation:3n,cursor:4n,revision:5n,issued:10n,expires:15n,coverage:15n};
function check(s,c=cert,now=12n,k=key){const b=encode(c);return eligible(s,b,sign(k,b),now);}
test('authenticated certificate partition, generation, cursor, revision and coverage',()=>{
  assert.equal(check(initial()),true);
  for(const name of ['issuer','tenant','generation','cursor','revision','coverage'])assert.equal(check(initial(),{...cert,[name]:cert[name]+1n}),false);
  assert.equal(check(initial(),cert,12n,oldKey),false);
  for(const name of ['ready','snapshotComplete','restartAnchored','clockTrusted'])assert.equal(check({...initial(),[name]:false}),false);
  assert.equal(check({...initial(),revision:6n}),false);
  assert.equal(check({...initial(),cursor:5n}),false);
});
test('certificate deadlines, maximum lifetime and restart anchor',()=>{
  let cases=0,accepted=0;
  for(let i=8n;i<=16n;i++)for(let e=8n;e<=22n;e++)for(let n=8n;n<=22n;n++){
    const expected=i>=10n&&n>=i&&n<e&&e-i<=5n;
    const result=check(initial(),{...cert,issued:i,expires:e},n);
    assert.equal(result,expected);cases++;if(result)accepted++;
  }
  assert.equal(cases,2025);assert.equal(accepted,105);
  const s=initial();assert.equal(check(s,cert,13n),true);assert.equal(check(s,cert,12n),false);assert.equal(check(s,cert,14n),false);
  assert.equal(check({...initial(),minIssued:11n}),false);
  assert.equal(check({...initial(),lastNow:MAX,minIssued:MAX}, {...cert,issued:MAX,expires:MAX},MAX),false);
  console.log('CERT_TIME_CASES='+cases+' accepted='+accepted);
});
test('all single-bit certificate and tag mutations rejected',()=>{
  const b=encode(cert),t=sign(key,b);let count=0;
  for(let i=0;i<b.length;i++)for(let bit=0;bit<8;bit++){const m=Buffer.from(b);m[i]^=1<<bit;assert.equal(eligible(initial(),m,t,12n),false);count++;}
  for(let i=0;i<t.length;i++)for(let bit=0;bit<8;bit++){const m=Buffer.from(t);m[i]^=1<<bit;assert.equal(eligible(initial(),b,m,12n),false);count++;}
  assert.equal(count,912);console.log('CERT_TAMPERS='+count);
  console.log('CERT_VECTOR='+t.toString('hex'));
});
