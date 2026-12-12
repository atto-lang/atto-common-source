// Candidate guest source, not an execution receipt. Uses exact shared library.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const operations = new Set(['acquire_lease','release_lease','add_reference','drop_reference','retire']);
const sourcePin = '80198d5a8cc6e3de32fb891e6069df7ee8f39d06';
const vectorsPin = 'bb3a22116440c44d48680465d9ef8c55d752f016';
export const blob = b => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
export function emit(source, raw) {
  assert.equal(blob(source),sourcePin,'shared code lease source changed');
  assert.equal(blob(raw),vectorsPin,'shared code lease vectors changed');
  const vectors = JSON.parse(raw.toString('utf8'));
  assert.equal(vectors.schema,'atto.hot-deploy.code-lease-v1');
  assert.equal(vectors.cases.length,7);
  const lines = ['','// Generated exact-source guest candidate; exit 0 only after all checks.', 'pub fnc main() -> int {'];
  let step = 0;
  for (const [i,c] of vectors.cases.entries()) {
    assert.ok(Number.isSafeInteger(c.id));
    const name = `ledger_${i}`;
    lines.push(`  let mut ${name} = CodeImageLedger.open(${c.id});`);
    lines.push(`  if ${name}.id() != ${Math.max(0,c.id)} || ${name}.lease_count() != 0 || ${name}.reference_count() != 0 || ${name}.is_retired() || ${name}.retire_admissible() != ${c.id>0} then return ${101+i}; fi`);
    for (const [op,result,leases,refs,retired] of c.steps) {
      assert.ok(operations.has(op));
      assert.ok([result,leases,refs].every(Number.isSafeInteger));
      assert.equal(typeof retired,'boolean');
      ++step;
      const admissible = c.id>0 && !retired && leases===0 && refs===0;
      lines.push(`  let actual_${step} = ${name}.${op}();`);
      lines.push(`  if actual_${step} != ${result} || ${name}.lease_count() != ${leases} || ${name}.reference_count() != ${refs} || ${name}.is_retired() != ${retired} || ${name}.retire_admissible() != ${admissible} then return ${step}; fi`);
    }
  }
  assert.equal(step,42);
  lines.push('  stdio.println("ATTO_CODE_LEASE_V1=42");','  return 0;','}','');
  return source.toString('utf8') + lines.join('\n');
}
export function emitCanonical() {
  return emit(readFileSync(new URL('stdlib/alloc/code_lease.atto',root)),readFileSync(new URL('contracts/v1/hot-deploy/lease-vectors-v1.json',root)));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.stdout.write(emitCanonical());
