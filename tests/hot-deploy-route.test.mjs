// Host reference for the shared hot-deploy routing contract
// (stdlib/core/deploy_route.atto, contracts/v1/hot-deploy/).
// Independent BigInt splitmix64 derivation of the bucket vectors, plus the
// cohort state machine decisions of stdlib/actor/deployment.atto restated as a
// host model. Not guest execution: compiled-guest evidence comes from each
// backend running the .atto module against the same vector file.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const M64 = (1n << 64n) - 1n;
function bucket(salt, key) {
  let z = ((key ^ salt) + 0x9e3779b97f4a7c15n) & M64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M64;
  z ^= z >> 31n;
  return Number(z % 10000n);
}

const vectors = readFileSync(new URL('../contracts/v1/hot-deploy/bucket-vectors-v1.txt', import.meta.url), 'utf8')
  .split('\n').filter(l => l && !l.startsWith('#'))
  .map(l => { const [s, k, b] = l.split(' '); return {salt: BigInt('0x' + s), key: BigInt('0x' + k), bucket: Number(b)}; });

test('bucket vectors match an independent BigInt splitmix64', () => {
  assert.ok(vectors.length >= 32);
  for (const v of vectors) assert.equal(bucket(v.salt, v.key), v.bucket, `${v.salt.toString(16)} ${v.key.toString(16)}`);
});

test('key vectors: an int is its own key, a text is the start of its SHA-256', () => {
  const rows = readFileSync(new URL('../contracts/v1/hot-deploy/key-vectors-v1.txt', import.meta.url), 'utf8')
    .split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(' '));
  assert.ok(rows.filter(r => r[0] === 'int').length >= 8 && rows.filter(r => r[0] === 'text').length >= 16);
  for (const [kind, value, key, expected] of rows) {
    const bytes = kind === 'int' ? Buffer.alloc(8) : createHash('sha256').update(Buffer.from(value === '-' ? '' : value, 'hex')).digest();
    if (kind === 'int') bytes.writeBigInt64BE(BigInt(value));
    assert.equal(bytes.subarray(0, 8).toString('hex'), key, `${kind} ${value}`);
    assert.equal(bucket(0xA770DE9107n, BigInt('0x' + key)), Number(expected), `${kind} ${value}`);
  }
});

test('1% of sequential keys routes to the candidate', () => {
  let hit = 0;
  for (let k = 0n; k < 100000n; k++) hit += bucket(0xA770DE9107n, k) < 100 ? 1 : 0;
  assert.ok(hit >= 900 && hit <= 1100, String(hit));
});

// Host restatement of actor/deployment.atto CohortRouting.
class Cohort {
  constructor(stable) { this.stable = stable; this.candidate = 0; this.bps = 0; this.epoch = 1; this.migrates = false; }
  member(b) { return this.candidate && b >= 0 && b < 10000 && b < this.bps ? this.candidate : this.stable; }
  restart(b) { return this.member(b); }
  stage(img, ok) { if (this.candidate) return 4; if (img < 1 || img === this.stable || !ok) return 2; this.candidate = img; this.migrates = false; return 0; }
  stageMigrating(img, ok, derivable) { if (this.candidate) return 4; if (img < 1 || img === this.stable || !ok || !derivable) return 2; this.candidate = img; this.migrates = true; return 0; }
  setTraffic(bps, e) {
    if (bps < 0 || bps > 10000) return 7; if (e !== this.epoch) return 3; if (bps > 0 && !this.candidate) return 5;
    if (this.migrates && ((bps !== 0 && bps !== 10000) || bps < this.bps)) return 9;
    this.bps = bps; this.epoch++; return 0;
  }
  promote(e) {
    if (e !== this.epoch) return 3; if (!this.candidate) return 5; if (this.bps !== 10000) return 4;
    this.stable = this.candidate; this.candidate = 0; this.migrates = false; this.bps = 0; this.epoch++; return 0;
  }
  abort(e) { if (e !== this.epoch) return 3; if (!this.candidate) return 5; if (this.bps !== 0) return 4; this.candidate = 0; this.migrates = false; this.epoch++; return 0; }
}

test('canary, restart seam, rollback and promote decisions', () => {
  const c = new Cohort(1);
  assert.equal(c.setTraffic(100, 1), 5);                 // no candidate
  assert.equal(c.stage(2, false), 2);                    // incompatible refused
  assert.equal(c.stage(2, true), 0);
  assert.equal(c.stage(3, true), 4);                     // one candidate at a time
  assert.equal(c.setTraffic(100, 1), 0);                 // 1% canary
  assert.equal(c.setTraffic(5000, 1), 3);                // stale epoch
  assert.equal(c.restart(99), 2);                        // canary key restarts on candidate
  assert.equal(c.restart(100), 1);                       // others on stable
  assert.equal(c.promote(2), 4);                         // not fully rolled out
  assert.equal(c.abort(2), 4);                           // traffic still on candidate
  assert.equal(c.setTraffic(0, 2), 0);                   // traffic rollback
  assert.equal(c.restart(99), 1);                        // restart after rollback -> stable
  assert.equal(c.abort(3), 0);
  assert.equal(c.stage(2, true), 0);
  assert.equal(c.setTraffic(10000, 4), 0);
  assert.equal(c.promote(5), 0);
  assert.equal(c.stable, 2);
  assert.equal(c.restart(9999), 2);
  assert.equal(c.epoch, 6);
});

test('stdlib modules expose the contract entry points', () => {
  const core = readFileSync(new URL('../stdlib/core/deploy_route.atto', import.meta.url), 'utf8');
  for (const f of ['deploy_bucket_v1', 'deploy_bps_valid', 'deploy_routes_to_candidate', 'deploy_generation_next',
                   'deploy_epoch_accepts', 'deploy_code_abi_compatible', 'deploy_int_key_hi', 'deploy_int_key_lo'])
    assert.match(core, new RegExp(`pub fnc ${f}\\(`));
  for (const [hi, lo, hex] of [[2654435769, 2135587861, '9e3779b97f4a7c15'], [3210233709, 484763065, 'bf58476d1ce4e5b9'],
                               [2496678331, 321982955, '94d049bb133111eb']]) {
    assert.equal(((BigInt(hi) << 32n) | BigInt(lo)).toString(16), hex);
    assert.ok(core.includes(`${hi}, ${lo}`) || core.includes(`, ${lo})`), hex);
  }
  const std = readFileSync(new URL('../stdlib/actor/deployment.atto', import.meta.url), 'utf8');
  for (const m of ['set_traffic', 'promote', 'abort', 'stage', 'stage_migrating']) assert.match(std, new RegExp(`mtd \\(mut self: CohortRouting\\) ${m}\\(`));
  assert.match(std, /pub restart_image\(int bucket\): int/);
  const alloc = readFileSync(new URL('../stdlib/actor/code_lease.atto', import.meta.url), 'utf8');
  for (const m of ['acquire_lease', 'release_lease', 'add_reference', 'drop_reference', 'retire'])
    assert.match(alloc, new RegExp(`mtd \\(mut self: CodeImageLedger\\) ${m}\\(`));
});

test('schema-changing candidate is promote-all or abort-before-routing (status 9)', () => {
  const c = new Cohort(1);
  assert.equal(c.stageMigrating(2, true, false), 2);    // not derivable
  assert.equal(c.stageMigrating(2, true, true), 0);
  assert.equal(c.setTraffic(100, 1), 9);                 // no partial canary
  assert.equal(c.epoch, 1);                              // refused calls do not advance
  assert.equal(c.abort(1), 0);                           // abort before routing is fine
  assert.equal(c.stageMigrating(2, true, true), 0);
  assert.equal(c.setTraffic(10000, 2), 0);               // promote-all
  assert.equal(c.setTraffic(0, 3), 9);                   // migrated members cannot go back
  assert.equal(c.setTraffic(5000, 3), 9);
  assert.equal(c.restart(0), 2);                         // restarts land on the new schema
  assert.equal(c.promote(3), 0);
  assert.equal(c.stable, 2);
  assert.equal(c.stage(3, true), 0);                     // a later code-only candidate canaries normally
  assert.equal(c.setTraffic(100, 4), 0);
});
