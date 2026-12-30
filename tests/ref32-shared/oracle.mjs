// Independent bounded reference for shared host-adapter behavior, not guest ABI.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const [inputPath,expectedPath]=process.argv.slice(2);
assert.ok(inputPath&&expectedPath);
const owner=[0,1,0,0],capacity=[2,2,2,1];
const heaps=capacity.map(n=>({closed:false,slots:Array.from({length:n},()=>({generation:1,live:false,retired:false,type:0,fields:[0n,0n,0n,0n]}))}));
const refs=new Map(),input=[],expected=[];
function emit(line,out){input.push(line);expected.push(out);}
function allocate(h,c,t,reg){
  const heap=heaps[h];
  const index=heap.slots.findIndex(s=>!s.live&&!s.retired);
  let token=0;
  if(!heap.closed&&owner[h]===c&&t>0&&index>=0){
    const s=heap.slots[index];s.live=true;s.type=t;
    token=(s.generation*1048576)+index+1;
    refs.set(reg,{heap:h,index,generation:s.generation});
  }else refs.delete(reg);
  emit('A '+[h,c,t,reg].join(' '),String(token));
}
function valid(h,c,t,reg){
  const r=refs.get(reg),heap=heaps[h];
  if(!r||heap.closed||owner[h]!==c||r.heap!==h||t<=0)return null;
  const s=heap.slots[r.index];
  return s.live&&!s.retired&&s.generation===r.generation&&s.type===t?s:null;
}
function read(h,c,t,offset,reg){
  const s=valid(h,c,t,reg);
  emit('R '+[h,c,t,offset,reg].join(' '),s&&offset>=0&&offset<=24&&offset%8===0?'1 '+s.fields[offset/8]:'0 0');
}
function write(h,c,t,offset,reg,value){
  const s=valid(h,c,t,reg);
  const good=!!s&&offset>=0&&offset<=24&&offset%8===0;
  if(good)s.fields[offset/8]=BigInt(value);
  emit('W '+[h,c,t,offset,reg,value].join(' '),good?'1':'0');
}
function release(h,c,t,reg){
  const s=valid(h,c,t,reg);
  if(s){s.live=false;s.type=0;s.fields.fill(0n);if(s.generation===4095)s.retired=true;else s.generation++;}
  emit('F '+[h,c,t,reg].join(' '),s?'1':'0');
}
function close(h){
  const heap=heaps[h];heap.closed=true;
  for(const s of heap.slots){s.live=false;s.retired=true;s.fields.fill(0n);}
  emit('C '+h,'1');
}
// Three heaps deliberately issue identical first numeric token.
for(let h=0;h<3;h++){allocate(h,owner[h],101,h);write(h,owner[h],101,0,h,100+h);}
assert.equal(expected[0],expected[2]);assert.equal(expected[0],expected[4]);
for(let h=0;h<3;h++)for(const caller of [0,1,2])for(const type of [0,101,102])for(const reg of [0,1,2,90])for(const offset of [-1,0,1,8,16,24,25,32]){
  read(h,caller,type,offset,reg);
  write(h,caller,type,offset,reg,BigInt(1000+h*100+caller*10+reg));
}
for(let h=0;h<3;h++){
  const c=owner[h];
  allocate(h,c,0,10+h);allocate(h,2,101,20+h);
  allocate(h,c,102,30+h);allocate(h,c,103,40+h);
  release(h,c,102,h); // wrong type
  release(h,c,101,(h+1)%3); // wrong arena
  release(h,c,101,h);
  release(h,c,101,h);
  allocate(h,c,101,50+h);
  for(const offset of [0,8,16,24])read(h,c,101,offset,50+h);
  read(h,c,101,0,h);
}
// Full 12-bit generation exhaustion on a separate one-slot arena.
for(let generation=1;generation<=4095;generation++){
  const reg=generation%2+60,old=(generation+1)%2+60;
  allocate(3,0,15,reg);
  assert.equal(expected.at(-1),String(generation*1048576+1));
  read(3,0,15,0,reg);read(3,0,15,0,old);
  write(3,0,15,24,reg,-9223372036854775808n);
  read(3,0,15,24,reg);
  release(3,0,15,reg);read(3,0,15,24,reg);
}
allocate(3,0,15,62);assert.equal(expected.at(-1),'0');
for(let h=0;h<4;h++){close(h);close(h);allocate(h,owner[h],101,99);read(h,owner[h],101,0,50+h);}
assert.equal(input.length,expected.length);
assert.ok(input.length>30000);
writeFileSync(inputPath,input.join('\n')+'\n');
writeFileSync(expectedPath,expected.join('\n')+'\n');
console.log('REF32_ORACLE_ROWS '+input.length);
