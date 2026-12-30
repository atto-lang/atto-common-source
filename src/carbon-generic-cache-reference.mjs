// Host reference only: not a guest compiler or a proof checker.
import { createHash } from 'node:crypto';
const fields = ['schema','compiler','target','configuration','definition','constraints','ownership','effects','dependencies'];
export function genericCacheKey(input) {
  if (!input || Object.keys(input).length !== fields.length ||
      fields.some(k => !Object.hasOwn(input,k))) throw new TypeError('incomplete cache identity');
  for (const k of fields.filter(k => k !== 'dependencies')) {
    if (typeof input[k] !== 'string' || !input[k].length) throw new TypeError('invalid '+k);
  }
  if (!Array.isArray(input.dependencies)) throw new TypeError('invalid dependencies');
  const deps = input.dependencies.map(d => {
    if (!Array.isArray(d) || d.length !== 2 || d.some(v => typeof v !== 'string' || !v.length))
      throw new TypeError('invalid dependency');
    return [...d];
  }).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  if (deps.some((d,i)=>i>0 && d[0]===deps[i-1][0])) throw new TypeError('duplicate dependency');
  return createHash('sha256').update(JSON.stringify(['atto-generic-cache-v1',...fields.slice(0,-1).map(k=>input[k]),deps])).digest('hex');
}
