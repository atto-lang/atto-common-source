import test from 'node:test'
import assert from 'node:assert/strict'
import { check, plan } from './properties.mjs'

const target = 'native64'
const layout = { target, layoutChecked: true }
const plain = fields => ({ ...layout, kind: 'plain', fields })
const facts = { semantic: true, effectsPreserved: true, liveSource: true,
  freshExclusive: true, aligned: true, checkedBounds: true, disjoint: true,
  actorAuthority: true, tenantAuthority: true }

test('nested changes invalidate prior evidence and retain the failing field', () => {
  const types = { Order: plain([['lines', 'Lines']]),
    Lines: { ...layout, kind: 'array', length: 3, element: 'Line' },
    Line: plain([['price', 'u64']]) }
  const query = () => check(types, target, 'Order', 'BitwiseCopyable')
  assert.equal(query().proven, true)
  types.Line.fields.push(['file', 'UniqueHandle'])
  types.Line.BitwiseCopyable = true
  assert.deepEqual(query().failure, ['lines', '[]', 'file', 'UniqueHandle'])
  assert.equal(check(types, target, 'Order', 'Relocatable').proven, true)
  assert.equal(check(types, target, 'Order', 'TriviallyDestructible').proven, false)
  assert.equal(plan(types, target, 'Order', 'copy!!', facts), 'semantic')
})

test('zero validity, size and movement are independent', () => {
  assert.equal(check({}, target, 'NonZeroU32', 'ZeroInitializable').proven, false)
  assert.equal(check({}, target, 'PinnedHandle', 'FixedSize').proven, true)
  assert.equal(check({}, target, 'PinnedHandle', 'Relocatable').proven, false)
})

test('unresolved, cyclic, mismatched and malformed layouts fail closed', () => {
  const types = { T: plain([['f', 'T']]), Empty: plain([]), Bad: plain([[]]) }
  for (const name of ['T', 'Unknown', 'Bad', 'toString'])
    assert.equal(check(types, target, name, 'FixedSize').proven, false)
  assert.equal(check(types, 'wasm32', 'Empty', 'FixedSize').proven, false)
  assert.equal(check(types, target, 'Empty', 'Copyable').proven, false)
})

test('both copy operators require all independent lowering obligations', () => {
  for (const op of ['copy!', 'copy!!']) {
    const run = f => plan({}, target, 'u32', op, f)
    assert.equal(run(facts), 'memcpy')
    for (const k of Object.keys(facts))
      assert.equal(run({ ...facts, [k]: undefined }), k === 'semantic' ? 'reject' : 'semantic')
  }
  assert.equal(plan({}, target, 'u32', 'move', facts), 'reject')
})
