import assert from 'node:assert/strict';
// Host model of the narrow candidate, not Atto guest execution.
const LIMIT = 2147483647n, MAX = (1n << 63n) - 1n, MIN = -MAX - 1n;
function read(cap, origin, extent, stride) {
  if (cap < 0n || origin < 0n || origin > cap) return false;
  if (extent < 0n || extent > LIMIT) return false;
  if (stride < -LIMIT || stride > LIMIT) return false;
  if (extent === 0n) return true;
  if (origin === cap) return false;
  const last = extent - 1n;
  return stride < 0n ? last * -stride <= origin : last * stride <= cap - 1n - origin;
}
function write(cap, origin, extent, stride) {
  return read(cap, origin, extent, stride) && (extent <= 1n || stride !== 0n);
}
let cases = 0;
for (let cap = -1n; cap <= 12n; cap++)
for (let origin = -2n; origin <= 14n; origin++)
for (let extent = -1n; extent <= 9n; extent++)
for (let stride = -8n; stride <= 8n; stride++) {
  const points = [];
  for (let i = 0n; i < extent; i++) points.push(origin + i * stride);
  const valid = cap >= 0n && origin >= 0n && origin <= cap && extent >= 0n && points.every(p => p >= 0n && p < cap);
  assert.equal(read(cap,origin,extent,stride),valid);
  assert.equal(write(cap,origin,extent,stride),valid && new Set(points).size === points.length);
  cases++;
}
const span = (LIMIT - 1n) * LIMIT;
const edge = [
  [MAX,MAX,0n,LIMIT,true,true], [MAX,MAX,1n,0n,false,false],
  [MAX,MAX-1n,1n,LIMIT,true,true], [span+1n,0n,LIMIT,LIMIT,true,true],
  [span,0n,LIMIT,LIMIT,false,false], [span+1n,span,LIMIT,-LIMIT,true,true],
  [span+1n,span-1n,LIMIT,-LIMIT,false,false], [MAX,0n,LIMIT,0n,true,false],
  [MAX,0n,LIMIT+1n,0n,false,false], [MAX,0n,1n,MIN,false,false],
  [MAX,0n,1n,MAX,false,false], [MIN,0n,0n,0n,false,false],
  [MAX,MIN,0n,0n,false,false], [0n,0n,0n,0n,true,true],
];
for (const [cap,origin,extent,stride,r,w] of edge) {
  assert.equal(read(cap,origin,extent,stride),r);
  assert.equal(write(cap,origin,extent,stride),w);
}
console.log(`MODEL_ONLY: ${cases} enumerated descriptors; ${edge.length} edge descriptors; read/write verdicts passed`);
