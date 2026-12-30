import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

// Independent host model of the resolver-to-codec projection, not a parser or guest compiler.
const u32 = n => { const b=Buffer.alloc(4); b.writeUInt32BE(n); return b; };
function frame(domain,pkg,...fields) {
    const parts=[domain,pkg,...fields].map(f=>Buffer.isBuffer(f)?f:Buffer.from(f,'utf8'));
    return Buffer.concat([Buffer.from('atto.source-id.v1\0'),...parts.flatMap(f=>[u32(f.length),f])]);
}
const site = c => frame('trace-site',c.pkg,c.path,c.routine,u32(c.line),u32(c.column),Buffer.concat(c.children.map(u32)));
const label = (c,l) => frame('trace-label',c.pkg,c.routine,l);
const stable = (c,k,l) => frame('trace-label-explicit',c.pkg,k,l);
function uuid(preimage) {
    const b=createHash('sha256').update(preimage).digest().subarray(0,16);
    b[6]=(b[6]&15)|128; b[8]=(b[8]&63)|128;
    const h=b.toString('hex'); return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
const origin={pkg:'org.example/payments',path:'src/pay.atto',routine:'payments::process(int)',line:42,column:16,children:[]};
const child=(c,index)=>({...c,children:[...c.children,index]});
const forward=c=>c;

test('known answers: direct, forwarded child path and stable explicit label',()=>{
    assert.equal(uuid(site(origin)),'80c20539-e7e3-8dc8-a9e1-e2bf3320bc9c');
    assert.equal(uuid(site(child(forward(child(origin,0)),1))),'5a47160c-140a-8c28-b170-799708f1f2d4');
    assert.equal(uuid(stable(origin,'payments.process','payment-failed')),'af397159-6896-82f2-93f6-5e8b1c720966');
});

test('bounded projection model: 4096 context tuples',()=>{
    const seen=new Set();
    const expectedLabel=label(origin,'failed'),expectedStable=stable(origin,'payments.process','failed');
    for(let line=1;line<=8;line++) for(let column=1;column<=8;column++)
        for(let a=0;a<8;a++) for(let b=0;b<8;b++) {
            const c={...origin,line,column};
            const x=child(child(c,a),b),y=forward(child(forward(child(forward(c),a)),b));
            const p=site(x),h=p.toString('hex');
            assert.deepEqual(p,site(y));
            assert(!seen.has(h)); seen.add(h);
            assert.deepEqual(label(x,'failed'),expectedLabel);
            assert.deepEqual(stable({...x,path:'moved.atto',routine:'renamed::f()'},'payments.process','failed'),expectedStable);
        }
    assert.equal(seen.size,4096);
});

test('projection negative controls detect omitted child, coordinate-sensitive label and package alias',()=>{
    const a=child(origin,0),b=child(origin,1);
    const droppedChild=c=>site({...c,children:[]});
    assert.notDeepEqual(site(a),site(b)); assert.deepEqual(droppedChild(a),droppedChild(b));
    const relocated={...origin,line:99};
    const badLabel=c=>frame('trace-label',c.pkg,c.routine,'failed',u32(c.line));
    assert.deepEqual(label(origin,'failed'),label(relocated,'failed')); assert.notDeepEqual(badLabel(origin),badLabel(relocated));
    const other={...origin,pkg:'other/pkg'};
    const badStable=c=>frame('trace-label-explicit','constant-package','payments.process','failed');
    assert.notDeepEqual(stable(origin,'payments.process','failed'),stable(other,'payments.process','failed'));
    assert.deepEqual(badStable(origin),badStable(other));
});
