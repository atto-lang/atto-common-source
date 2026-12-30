import assert from 'node:assert/strict';
import test from 'node:test';

// Independent host reference: iterate Unicode scalars after validating UTF-16.
function position(source, offset) {
    if (typeof source !== 'string' || !source.isWellFormed() || !Number.isInteger(offset)
        || offset < 0 || offset > source.length || /\r(?!\n)/u.test(source)) throw new RangeError('invalid source');
    let line=1, column=1, index=0;
    const tokens = source.match(/\r\n|[\s\S]/gu) ?? [];
    for (const token of tokens) {
        if (index === offset) return [line,column];
        index += token.length;
        if (token === '\r\n' || token === '\n') { line++; column=1; } else column++;
    }
    if (index === offset) return [line,column];
    throw new RangeError('invalid offset');
}

test('logical scalar coordinates: 256 four-scalar rows, LF and CRLF',()=>{
    const symbols=['a','é','\u0301','😀']; let cases=0;
    for(let n=0;n<256;n++) {
        const row=Array.from({length:4},(_,i)=>symbols[(n>>(2*i))&3]).join('');
        let offset=0;
        for(let column=1;column<=5;column++) {
            for(const newline of ['\n','\r\n']) {
                const source=row+newline+row;
                assert.deepEqual(position(source,offset),[1,column]);
                assert.deepEqual(position(source,row.length+newline.length+offset),[2,column]);
                cases+=2;
            }
            if(column<5) offset+=String.fromCodePoint(row.codePointAt(offset)).length;
        }
        assert.throws(()=>position(row+'\r\n'+row,row.length+1),RangeError);
    }
    assert.equal(cases,5120);
});
test('malformed source and offset controls',()=>{
    for(const [s,i] of [['😀',1],['a\ud800',0],['\udc00a',2],['a\rb',0],['a',-1],['a',2],[null,0]])
        assert.throws(()=>position(s,i),RangeError);
    assert.deepEqual(position('',0),[1,1]);
    assert.deepEqual(position('\n\n',2),[3,1]);
});
test('negative controls distinguish UTF-16 columns and CRLF double counting',()=>{
    assert.deepEqual(position('😀x',2),[1,2]);
    assert.notEqual(2+1,position('😀x',2)[1]);
    assert.deepEqual(position('a\r\nb',3),[2,1]);
    assert.notEqual('a\r\n'.split(/[\r\n]/).length,position('a\r\nb',3)[0]);
});
