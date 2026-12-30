import assert from 'node:assert/strict';
import test from 'node:test';

// Shared finite signature contract; resolver authentication is separate.
const signatures = new Map([
    ['', 'TRACE'], ['s', 'TRACE_LABEL'], ['si', 'TRACE_EXPLICIT'],
    ['ss', 'TRACE_LABEL_EXPLICIT'], ['sis', 'TRACE_LABEL_FILE'],
]);
const routineOnly = new Set(['ROUTINE_ID','TRACE','TRACE_LABEL']);
const bindings = ['FILE_NAME','FILE_PATH','LINE','COLUMN','FILE_ID','TYPE_ID',
    'NAMED_ID','NAMESPACED_ID','TRACE_EXPLICIT','TRACE_LABEL_EXPLICIT','TRACE_LABEL_FILE',
    ...routineOnly];
function select(args) {
    const key = args.map(a => a.kind).join('');
    const binding = signatures.get(key);
    if (!binding) throw new RangeError('unsupported signature');
    return binding;
}
test('all 40 argument-kind sequences of lengths zero through three', () => {
    let accepted=0, rejected=0;
    for(let n=0;n<=3;n++) for(let k=0;k<3**n;k++) {
        let v=k; const args=[];
        for(let j=0;j<n;j++) { args.push({kind:'sit'[v%3]}); v=Math.floor(v/3); }
        const [a,b,c]=args.map(x=>x.kind);
        const expected = n===0 ? 'TRACE' : n===1 && a==='s' ? 'TRACE_LABEL'
            : n===2 && a==='s' && b==='i' ? 'TRACE_EXPLICIT'
            : n===2 && a==='s' && b==='s' ? 'TRACE_LABEL_EXPLICIT'
            : n===3 && a==='s' && b==='i' && c==='s' ? 'TRACE_LABEL_FILE' : null;
        if(expected===null) { assert.throws(()=>select(args),RangeError); rejected++; }
        else { assert.equal(select(args),expected); accepted++; }
    }
    assert.deepEqual({accepted,rejected},{accepted:5,rejected:35});
    assert.throws(()=>select([{kind:'s'},{kind:'i'},{kind:'s'},{kind:'s'}]),RangeError);
});
test('scope admission and no UUID-text coercion', () => {
    assert.equal(bindings.filter(b=>!routineOnly.has(b)).length,11);
    assert.equal(routineOnly.size,3);
    const uuid='00112233-4455-8677-8899-aabbccddeeff';
    assert.equal(select([{kind:'s',value:'pay.atto'},{kind:'s',value:uuid}]),'TRACE_LABEL_EXPLICIT');
    assert.equal(select([{kind:'s',value:'pay.atto'},{kind:'i',value:uuid}]),'TRACE_EXPLICIT');
});
