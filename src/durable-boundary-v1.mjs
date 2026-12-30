// Reference admission oracle for compiler and host conformance fixtures.
// Only consume verified MIR facts and authenticated host evidence.
const ops = new Set(['checkpoint!', 'fork!', 'migrate!']);
const identity = ['actor', 'incarnation', 'epoch', 'revision'];
function valid(g) {
  return g && typeof g.actor === 'string' && g.actor.length > 0 &&
    identity.slice(1).every(k => Number.isSafeInteger(g[k]) && g[k] >= (k === 'revision' ? 0 : 1));
}
export function admit(f) {
  if (!ops.has(f?.operation)) return 'unsupported';
  if (f.suspends !== true || f.criticalDepth !== 0) return 'suspension';
  if (f.exclusiveBorrows !== 0 || f.persistable !== true) return 'ownership';
  if (f.authorized !== true || f.supervised !== true) return 'capability';
  if (!valid(f.expected) || !valid(f.current) ||
      identity.some(k => f.expected[k] !== f.current[k])) return 'stale';
  if (f.consistentCut !== true) return 'snapshot';
  if (f.operation === 'fork!' && (f.freshIdentity !== true ||
      f.copiesPendingEffects !== false)) return 'fork';
  if (f.operation === 'migrate!' && (f.admissionClosed !== true ||
      f.otherInFlight !== 0 || f.effectsReconciled !== true ||
      f.destinationAuthorized !== true)) return 'migration';
  return 'eligible';
}
