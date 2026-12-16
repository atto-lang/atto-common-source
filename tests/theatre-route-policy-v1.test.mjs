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
  return checks;
}
test('routing reference deterministic, bounded, fail-closed policy vectors',()=>console.log('checks='+check_reference()));
