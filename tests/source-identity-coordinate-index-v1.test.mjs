import assert from 'node:assert/strict';
import test from 'node:test';

// Portable bounded corpus: all 6^5 sequences, represented independently in UTF-8 and UTF-16.
const tokens = ['a', 'é', '\u0301', '😀', '\n', '\r\n'];
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function scalarIndex(bytes) {
    const source = decoder.decode(bytes);
    if (/\r(?!\n)/u.test(source)) throw new RangeError('isolated CR');
    const rows = source.match(/\r\n|[\s\S]/gu) ?? [];
    const positions = new Map();
    let byte = 0, line = 1, column = 1;
    for (const token of rows) {
        positions.set(byte, [line, column]);
        byte += Buffer.byteLength(token);
        if (token === '\n' || token === '\r\n') { line++; column = 1; }
        else column++;
    }
    positions.set(byte, [line, column]);
    return positions;
}

test('shared generated corpus: UTF-8 byte positions versus UTF-16 boundaries', () => {
    let valid = 0, bad16 = 0, bad8 = 0;
    for (let n = 0; n < 7776; n++) {
        let v = n;
        const sequence = Array.from({ length: 5 }, () => { const t = tokens[v % 6]; v = Math.floor(v / 6); return t; });
        const text = sequence.join(''), bytes = Buffer.from(text);
        const index = scalarIndex(bytes);
        let byte = 0, unit = 0, line = 1, column = 1;
        const offsets = new Set();
        for (const token of sequence) {
            assert.deepEqual(index.get(byte), [line, column]); offsets.add(unit); valid++;
            byte += Buffer.byteLength(token); unit += token.length;
            if (token === '\n' || token === '\r\n') { line++; column = 1; } else column++;
        }
        assert.deepEqual(index.get(byte), [line, column]); offsets.add(unit); valid++;
        bad16 += text.length + 1 - offsets.size;
        bad8 += bytes.length + 1 - index.size;
        assert.equal(index.size, offsets.size);
    }
    assert.deepEqual({ valid, bad16, bad8 }, { valid: 46656, bad16: 12960, bad8: 38880 });
});

test('invalid UTF-8 and isolated CR rejected, BOM is a scalar', () => {
    for (const bytes of [[0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf0, 0x9f], [0xff], [13]])
        assert.throws(() => scalarIndex(Uint8Array.from(bytes)));
    assert.deepEqual(scalarIndex(Buffer.from('\ufeffx')).get(3), [1, 2]);
});
