// Host reference for resolved, layout-checked types only. Never consume user proofs.
const properties = new Set(['FixedSize', 'BitwiseCopyable', 'Relocatable',
  'ZeroInitializable', 'TriviallyDestructible'])
const scalars = new Set(['u8', 'u16', 'u32', 'u64'])
const leaves = new Map([
  ['NonZeroU32', new Set([...properties].filter(p => p !== 'ZeroInitializable'))],
  ['UniqueHandle', new Set(['FixedSize', 'Relocatable'])],
  ['PinnedHandle', new Set(['FixedSize'])]
])

// Fresh memo per assertion. A subsequent query cannot reuse a stale field proof.
export function check(types, target, root, property) {
  const memo = new Map()
  const active = new Set()
  function visit(name) {
    if (typeof name !== 'string') return ['invalid type']
    if (scalars.has(name)) return null
    if (leaves.has(name)) return leaves.get(name).has(property) ? null : [name]
    if (memo.has(name)) return memo.get(name)
    if (active.has(name)) return ['inline cycle', name]
    const t = Object.hasOwn(types, name) && types[name]
    if (!t || t.target !== target || t.layoutChecked !== true) return ['unverified layout', name]
    let fields
    if (t.kind === 'plain' && Array.isArray(t.fields)) {
      fields = t.fields
    } else if (t.kind === 'array' && Number.isSafeInteger(t.length) && t.length >= 0) {
      fields = [['[]', t.element]]
    } else return ['unsupported', name]
    active.add(name)
    let failure = null
    const seen = new Set()
    for (const pair of fields) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string'
          || !pair[0] || seen.has(pair[0])) {
        failure = ['invalid field', name]
        break
      }
      seen.add(pair[0])
      const cause = visit(pair[1])
      if (cause) {
        failure = [pair[0], ...cause]
        break
      }
    }
    active.delete(name)
    memo.set(name, failure)
    return failure
  }
  const failure = properties.has(property) && typeof target === 'string' && target.length
    ? visit(root) : ['invalid query']
  return { root, target, property, proven: failure === null, failure }
}

// Semantic eligibility and region facts are separate upstream obligations.
export function plan(types, target, root, operation, facts) {
  if (!['copy!', 'copy!!'].includes(operation) || facts?.semantic !== true) return 'reject'
  const required = ['effectsPreserved', 'liveSource', 'freshExclusive', 'aligned',
    'checkedBounds', 'disjoint', 'actorAuthority', 'tenantAuthority']
  return required.every(k => facts[k] === true)
    && check(types, target, root, 'BitwiseCopyable').proven ? 'memcpy' : 'semantic'
}
