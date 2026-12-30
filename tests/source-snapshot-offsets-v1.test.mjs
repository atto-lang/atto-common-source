import assert from 'node:assert/strict';
import test from 'node:test';

// Independent host reference, not a compiler parser or authenticated source resolver.
function snapshot(source, entries) {
    const owned = new Map(entries);
    return Object.freeze({ source, offsetOf(site) {
        if (!owned.has(site)) throw new RangeError('unbound source site');
        return owned.get(site);
    } });
}
test('snapshot-local identity, immutable enrollment, equal-valued and foreign sites', () => {
    const source = 'x'.repeat(64), snapshots = [], originals = [];
    for (let i = 0; i < 64; i++) {
        const sites = Array.from({length:16}, () => Object.freeze({ value:1 }));
        const entries = new Map(sites.map((site,j) => [site,(i+j)%65]));
        snapshots.push(snapshot(source,entries)); originals.push(sites);
        entries.clear();
    }
    let admitted=0, foreign=0, forged=0;
    for(let i=0;i<64;i++) for(let j=0;j<16;j++) {
        assert.equal(snapshots[i].offsetOf(originals[i][j]),(i+j)%65); admitted++;
        assert.throws(()=>snapshots[i].offsetOf({value:1}),RangeError); forged++;
        for(let k=0;k<64;k++) if(k!==i) {
            assert.throws(()=>snapshots[i].offsetOf(originals[k][j]),RangeError); foreign++;
        }
    }
    assert.deepEqual({admitted,foreign,forged},{admitted:1024,foreign:64512,forged:1024});
});
test('negative controls: structural equality and aliasing a mutable builder', () => {
    const a=Object.freeze({value:1}), b=Object.freeze({value:1});
    const entries=new Map([[a,0]]), good=snapshot('x',entries);
    const byValue = new Map([[JSON.stringify(a),0]]);
    assert.equal(byValue.get(JSON.stringify(b)),0);
    assert.throws(()=>good.offsetOf(b),RangeError);
    const aliased=site=>entries.get(site);
    entries.clear();
    assert.equal(aliased(a),undefined);
    assert.equal(good.offsetOf(a),0);
});
