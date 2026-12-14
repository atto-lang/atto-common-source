// Host-only independent integer oracle; never a cryptographic RNG.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const mask = (1n << 32n) - 1n;
function philox(words, key) {
  let [a,b,c,d] = words.map(BigInt);
  let [k,l] = key.map(BigInt);
  for (let round=0; round<10; ++round) {
    const left = a * 0xd2511f53n, right = c * 0xcd9e8d57n;
    [a,b,c,d] = [(right >> 32n)^b^k, right&mask, (left >> 32n)^d^l, left&mask];
    k = (k+0x9e3779b9n)&mask;
    l = (l+0xbb67ae85n)&mask;
  }
  return [a,b,c,d].map(x => x.toString(16).padStart(8,'0')).join(' ');
}
assert.equal(philox([0,0,0,0],[0,0]), '6627e8d5 e169c58d bc57ac4c 9b00dbd8');
assert.equal(philox(Array(4).fill(mask),[mask,mask]), '408f276d 41c83b0e a20bc7c6 6d5451fd');
assert.equal(philox([0x243f6a88,0x85a308d3,0x13198a2e,0x03707344],[0xa4093822,0x299f31d0]), 'd16cfe09 94fdcceb 5001e420 24126ea1');
const lines = readFileSync(process.argv[2], 'utf8').trimEnd().split('\n');
assert.equal(lines.length,4096);
for (let i=0; i<lines.length; ++i) {
  assert.equal(lines[i],philox([i%64,0,Math.floor(i/64),0],[0x12345678,0x9abcdef0]),`block ${i}`);
}
console.log('HOST_ONLY C/BigInt differential: 3 oracle KATs, 4096 blocks / 16384 words agree; GUEST_CONFORMANCE=NOT_EXECUTED');
