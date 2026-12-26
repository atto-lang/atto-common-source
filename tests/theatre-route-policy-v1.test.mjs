import { test } from 'node:test';
import { select_route, forward_route } from '../src/theatre-route-policy-v1.mjs';

export function check_reference(select=select_route, forward=forward_route) {
  let checks=0;
  const eq=(actual,expected)=>{checks++;if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(JSON.stringify({actual,expected}))};
  const rejects=fn=>{checks++;let rejected=false;try{fn()}catch(e){if(!(e instanceof TypeError))throw e;rejected=true}if(!rejected)throw Error('expected invalid-input rejection')};
  const req={tenant:'t',service:'s',protocol:'p',generation:2,now:10,deadline:100,bytes:8};
  const make=(id,overrides={})=>({id,node:id,tenant:'t',service:'s',protocol:'p',generation:2,expires_at:50,slots:1,free_bytes:8,outstanding:1,weight:1,authorized:true,ready:true,draining:false,...overrides});
  const a=make('a',{outstanding:4}),b=make('b',{outstanding:2}),c=make('c',{outstanding:3,weight:2});
  const hint=id=>({kind:'hint',endpoint:id,generation:2});
  const unavailable={kind:'unavailable'};
  const least={kind:'least_loaded'};
  eq(select([b,c,a],req,least),hint('c'));
  eq(select([a,b,c],req,{kind:'round_robin',index:0}),hint('a'));
  eq(select([c,b,a],req,{kind:'round_robin',index:4}),hint('b'));
  eq(select([c,a,b],req,{kind:'power_of_two',index:0}),hint('b'));
  eq(select([c,a,b],req,{kind:'power_of_two',index:3}),hint('c'));
  eq(select([a,b,c],req,{kind:'local_first',local_node:'a'}),hint('a'));
  eq(select([a,b,c],req,{kind:'local_first',local_node:'x'}),hint('c'));
  eq(select([a,b,c],{...req,keyed_endpoint:'a'},least),hint('a'));
  eq(select([a,b,c],{...req,keyed_endpoint:'missing'},least),unavailable);
  eq(select([a,b,c],{...req,now:100},least),{kind:'deadline'});
  eq(select([],req,least),unavailable);
  for(const patch of [
    {authorized:false},{ready:false},{draining:true},{tenant:'other'},{service:'other'},
    {protocol:'other'},{generation:1},{expires_at:10},{slots:0},{free_bytes:7}
  ]) {
    eq(select([make('x',patch)],req,least),unavailable);
    eq(select([make('x',patch),a],req,least),hint('a'));
  }
  eq(select([a,make('b',{authorized:false})],{...req,keyed_endpoint:'b'},least),unavailable);
  eq(select([make('z'),make('a')],req,least),hint('a'));
  eq(select([make('b',{outstanding:Number.MAX_SAFE_INTEGER,weight:Number.MAX_SAFE_INTEGER-1}),make('a',{outstanding:Number.MAX_SAFE_INTEGER-1,weight:Number.MAX_SAFE_INTEGER-2})],req,least),hint('b'));
  for(const patch of [{weight:0},{slots:-1},{outstanding:NaN},{authorized:1},{id:'bad id'},{free_bytes:Infinity}])rejects(()=>select([make('x',patch)],req,least));
  rejects(()=>select([a,a],req,least));
  rejects(()=>select([a],req,{kind:'unknown'}));
  rejects(()=>select([a],req,{kind:'round_robin',index:-1}));
  rejects(()=>select([a],{...req,bytes:-1},least));
  const initial={hops:2,deadline:100,visited:['a']};
  const first=forward(initial,'b',10);
  eq(first,{kind:'forward',state:{hops:1,deadline:100,visited:['a','b']}});
  eq(forward(first.state,'a',11),{kind:'cycle'});
  const second=forward(first.state,'c',11);
  eq(second,{kind:'forward',state:{hops:0,deadline:100,visited:['a','b','c']}});
  eq(forward(second.state,'d',12),{kind:'exhausted'});
  eq(forward(initial,'b',100),{kind:'deadline'});
  eq(initial,{hops:2,deadline:100,visited:['a']});
  rejects(()=>forward({...initial,hops:17},'b',10));
  rejects(()=>forward({...initial,visited:['a','a']},'b',10));
  rejects(()=>forward({...initial,visited:[]},'b',10));
  // Exhaustive combinations of four admission gates.
  for(let mask=0;mask<16;mask++){
    const e=make('x',{authorized:!!(mask&1),ready:!!(mask&2),draining:!(mask&4),slots:mask&8?1:0});
    eq(select([e],req,least),mask===15?hint('x'):unavailable);
  }
  // Enumerate every ordered pair over a small fixed routing domain.
  for(let n=1;n<=5;n++){
    const es=Array.from({length:n},(_,i)=>make('e'+i,{outstanding:i}));
    for(let index=0;index<n*Math.max(1,n-1);index++){
      const i=index%n;
      const j=n===1?i:(i+1+Math.floor(index/n)%(n-1))%n;
      const policy={kind:'power_of_two',index};
      eq(select(es,req,policy),hint('e'+Math.min(i,j)));
      eq(select([...es].reverse(),req,policy),select(es,req,policy));
    }
  }
  // Enumerate valid forwarding states and verify a decreasing hop bound.
  const nodes=['a','b','c','d'];
  function walk(s){
    for(const next of nodes){
      const got=forward(s,next,10);
      if(!s.hops)eq(got,{kind:'exhausted'});
      else if(s.visited.includes(next))eq(got,{kind:'cycle'});
      else {
        eq(got,{kind:'forward',state:{hops:s.hops-1,deadline:s.deadline,visited:[...s.visited,next]}});
        walk(got.state);
      }
    }
  }
  for(let hops=0;hops<=3;hops++)walk({hops,deadline:100,visited:['a']});
  rejects(()=>forward({hops:1,deadline:100,visited:Array(1)},'b',10));
  return checks;
}
test('routing reference deterministic, bounded, fail-closed policy vectors',()=>console.log('checks='+check_reference()));

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { create_receiver } from '../src/theatre-route-policy-v1.mjs';

const scope = {tenant:'t', service:'s', protocol:'p', generation:2};
const request = {...scope, actor:'account-7', principal:'alice', correlation:'c', epoch:7, bytes:3};
const live = {...scope, actor:'account-7', principal:'alice', owner:'a', epoch:7, now:12, expires_at:40,
  deadline:30, authorized:true, graph_allowed:true, capable:true, compatible:true,
  ready:true, draining:false};
const limits = {...scope, endpoint:'a', slots:2, bytes:5};
const hint = select_route([{...scope, id:'a', node:'n', slots:2, free_bytes:5,
  outstanding:0, weight:1, expires_at:40, authorized:true, ready:true, draining:false}],
  {...request, keyed_endpoint:'a', now:10, deadline:30}, {kind:'least_loaded'});

test('receiver rejects stale or unauthorized attempts before charging', () => {
  const receiver = create_receiver(limits);
  for (const [key,value] of Object.entries({...live, actor:'account-8', principal:'bob', owner:'b', epoch:8,
    generation:3, tenant:'other', service:'other', protocol:'v2', now:30, expires_at:12,
    authorized:false, graph_allowed:false, capable:false, compatible:false,
    ready:false, draining:true, deadline:12})) {
    for (const replacement of [value, undefined]) {
      const result = receiver.admit(hint, request, {...live,[key]:replacement}, Buffer.alloc(3));
      assert.notEqual(result.kind,'admitted',key);
    }
  }
  assert.equal(receiver.admit(hint, request, live, Buffer.alloc(4)).kind,'invalid');
  assert.deepEqual(receiver.usage(), {slots:0, bytes:0});
});

test('bounded count and byte accounting agrees with exhaustive short histories', () => {
  // Three payload sizes plus FIFO and LIFO retirement, six operations.
  for (let trace=0; trace<5**6; trace++) {
    const receiver = create_receiver(limits);
    const active = [];
    for (let code=trace, i=0; i<6; i++,code=Math.floor(code/5)) {
      const op = code%5;
      if (op<3) {
        const bytes = [0,2,4][op];
        const allowed = active.length < 2 && active.reduce((s,x)=>s+x.bytes,bytes)<=5;
        const result = receiver.admit(hint,{...request,bytes,correlation:String(i)},live,Buffer.alloc(bytes));
        assert.equal(result.kind,allowed?'admitted':'overloaded');
        if (allowed) active.push({bytes,lease:result.lease});
      } else if (active.length) {
        const {lease} = op===3 ? active.shift() : active.pop();
        assert.equal(receiver.retire(lease),true);
        assert.equal(receiver.retire(lease),false);
      }
      assert.deepEqual(receiver.usage(),{slots:active.length,bytes:active.reduce((s,x)=>s+x.bytes,0)});
    }
  }
});

test('separate receiver process fences a handoff while old work drains', {timeout:10000}, async t => {
  const child = fork(new URL('./fixtures/theatre-receiver.mjs',import.meta.url), [], {execArgv:[]});
  t.after(()=>child.kill());
  async function send(message) {
    const reply = once(child,'message');
    child.send(message);
    return (await reply)[0];
  }
  const attempt = {hint,request};
  assert.equal(await send(attempt),'admitted');
  assert.equal(await send({control:'handoff'}),'moved');
  assert.equal(await send(attempt),'fenced');
  const fresh = {hint,request:{...request,epoch:8,correlation:'new'}};
  assert.equal(await send(fresh),'overloaded');
  assert.equal(await send({control:'drained'}),true);
  assert.equal(await send({control:'drained'}),false);
  assert.equal(await send(fresh),'admitted');
});

test('preflight binds the admitted identity until physical retirement', () => {
  const receiver = create_receiver(limits);
  const mutable = {...request};
  const {lease} = receiver.admit({...hint}, mutable, live, Buffer.alloc(3));
  assert.equal(receiver.recheck(lease,live).kind,'current');
  for (const change of [{epoch:8},{actor:'other'},{generation:3},{principal:'other'},
    {authorized:false},{draining:true},{now:30},{expires_at:12}]) {
    Object.assign(mutable, request, change);
    assert.notEqual(receiver.recheck(lease,{...live,...change}).kind,'current');
    assert.deepEqual(receiver.usage(),{slots:1,bytes:3});
  }
  assert.equal(create_receiver(limits).recheck(lease,live).kind,'fenced');
  assert.equal(receiver.retire(lease),true);
  assert.equal(receiver.recheck(lease,live).kind,'fenced');
});

test('own length properties cannot discount a payload', () => {
  const receiver = create_receiver(limits);
  const data = Buffer.alloc(6);
  Object.defineProperty(data,'length',{value:3});
  assert.equal(receiver.admit(hint,request,live,data).kind,'invalid');
  assert.equal(receiver.admit(hint,{...request,bytes:6},live,data).kind,'overloaded');
  assert.deepEqual(receiver.usage(),{slots:0,bytes:0});
});
