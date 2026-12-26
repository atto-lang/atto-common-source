import assert from 'node:assert/strict';
import test from 'node:test';

// Host-only abstract inventory. Synthetic UUIDs exercise collisions without a hash attack.
const actions = [
    { id: 1, preimage: 'label-a', site: 'site1' },
    { id: 1, preimage: 'label-a', site: 'site2' },
    { id: 2, preimage: 'named-b', site: null },
    { id: 2, preimage: 'named-c', site: null },
    { id: 3, preimage: 'named-d', site: null },
    { id: 1, preimage: 'label-a', site: null, invalid: true },
];
function transition(state, action) {
    if (action.invalid) return { admitted: false, state };
    const old = state.find(e => e.id === action.id);
    if (old) return { admitted: old.preimage === action.preimage && old.site === action.site, state };
    if (state.length >= 2) return { admitted: false, state };
    return { admitted: true, state: [...state, action] };
}

test('all length-five histories agree with the shared bounded inventory counts', () => {
    let admitted = 0, rejected = 0;
    const histories = actions.length ** 5;
    for (let h = 0; h < histories; h++) {
        let remaining = h, state = [];
        for (let step = 0; step < 5; step++) {
            const action = actions[remaining % actions.length];
            remaining = Math.floor(remaining / actions.length);
            const before = state;
            const result = transition(state, action);
            state = result.state;
            if (result.admitted) admitted++; else { rejected++; assert.equal(state, before); }
            assert(state.length <= 2);
            assert.equal(new Set(state.map(e => e.id)).size, state.length);
            for (const previous of before) assert(state.includes(previous));
        }
    }
    assert.deepEqual({ histories, admitted, rejected }, { histories: 7776, admitted: 22592, rejected: 16288 });
    console.log(`${histories} histories; ${admitted + rejected} transitions; ${admitted} admitted; ${rejected} rejected`);
});

test('negative controls detect incorrect replay and collision policies', () => {
    const a = [actions[0]], b = [actions[2]];
    assert.equal(transition(a, actions[0]).admitted, true);
    assert.equal(transition(a, actions[1]).admitted, false);
    assert.equal(transition(b, actions[3]).admitted, false);
    const uuidOnly = (state, action) => state.some(e => e.id === action.id);
    assert.equal(uuidOnly(a, actions[1]), true);
    assert.equal(uuidOnly(b, actions[3]), true);
    const preimageOnly = (state, action) => state.some(e => e.preimage === action.preimage);
    assert.equal(preimageOnly(a, actions[1]), true);
});
