// The regenerate-and-compare check itself, with a stand-in for attoc.
// .github/workflows/generated-interfaces.yml runs the same tool with the real compilers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { committed, KINDS, readContract } from '../tools/stdlib-interfaces.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOL = path.join(ROOT, 'tools/stdlib-interfaces.mjs');
const PIN = 'a'.repeat(40);

// Reads `name` lines from the unit and writes one int function for each.
const STAND_IN = `#!${process.execPath}
const [mode, , unit, file] = process.argv.slice(2);
const names = require('fs').readFileSync(file, 'utf8').split('\\n').filter((l) => l && !l.startsWith('//'));
if (names.includes('generic')) { console.error(file + ':1:1: E_HEADER_GENERIC: generic'); process.exit(1); }
const symbols = names.map((n) => 'atto_' + unit.replaceAll('/', '_') + '_' + n);
if (mode === '--emit-abi') console.log(JSON.stringify({ functions: symbols.map((symbol) => ({ symbol })) }));
else if (mode === '--emit-header=atto') console.log(names.join('\\n'));
else console.log('#include <stdint.h>\\n' + symbols.map((s) => 'int64_t ' + s + '(void);').join('\\n'));
`;
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), 'atto-interfaces-bin-'));
const ATTOC = path.join(BIN, 'attoc');
fs.writeFileSync(ATTOC, STAND_IN, { mode: 0o755 });
test.after(() => fs.rmSync(BIN, { recursive: true, force: true }));

function repo(t, units, change = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atto-interfaces-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  for (const [unit, text] of Object.entries(units)) put(`stdlib/${unit}.atto`, text);
  const names = Object.keys(units);
  put('contracts/generated-interfaces-v1.json', JSON.stringify({
    schema: 'atto.generated.interfaces.v1',
    generator: { repository: 'atto-lang/atto-source.rs', revision: PIN },
    provider: { repository: 'atto-lang/atto-source.c', revision: PIN },
    units: names, linked: names.slice(0, 1), ...change,
  }));
  const run = (command) => {
    const r = spawnSync(process.execPath, [TOOL, command, '--root', root, '--attoc', ATTOC], { encoding: 'utf8' });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  return { root, put, run };
}

test('written files pass, and a change that leaves the interface alone still passes', (t) => {
  const { root, put, run } = repo(t, { 'core/a': 'one\ntwo\n', 'core/policy/b': 'three\n' });
  assert.equal(run('check').status, 1);
  assert.equal(run('write').status, 0);
  assert.equal(committed(root).length, 2 * Object.keys(KINDS).length);
  put('stdlib/core/a.atto', '// comment\none\ntwo\n');
  const ok = run('check');
  assert.equal(ok.status, 0, ok.text);
});

test('a stale, edited, missing or extra file fails and is named', (t) => {
  const { root, put, run } = repo(t, { 'core/a': 'one\n' });
  run('write');
  const good = Object.fromEntries(committed(root).map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
  const rejected = (why) => {
    const r = run('check');
    assert.equal(r.status, 1);
    assert.match(r.text, /^E_INTERFACE_STALE: /);
    assert.ok(r.text.includes(why), r.text);
  };
  put('stdlib/core/a.atto', 'one\ntwo\n');
  for (const suffix of Object.keys(KINDS)) rejected(`differs: stdlib/core/a${suffix}`);
  put('stdlib/core/a.atto', 'one\n');
  for (const [file, text] of Object.entries(good)) {
    put(file, `${text} `);
    rejected(`differs: ${file}`);
    fs.rmSync(path.join(root, file));
    rejected(`missing: ${file}`);
    put(file, text);
  }
  put('stdlib/core/gone.atto.h', '');
  rejected('not generated: stdlib/core/gone.atto.h');
  assert.equal(run('write').status, 0);
  assert.equal(fs.existsSync(path.join(root, 'stdlib/core/gone.atto.h')), false);
});

test('a unit the compiler rejects fails and writes nothing', (t) => {
  const { root, run } = repo(t, { 'core/a': 'one\n', 'core/b': 'generic\n' });
  const r = run('write');
  assert.equal(r.status, 1);
  assert.match(r.text, /E_INTERFACE_COMPILER: core\/b: .*E_HEADER_GENERIC/);
  assert.deepEqual(committed(root), []);
});

test('two units may not export the same C symbol', (t) => {
  const { run } = repo(t, { 'core/a': 'b_c\n', 'core/a/b': 'c\n' });
  assert.match(run('write').text, /E_INTERFACE_SYMBOL: atto_core_a_b_c is exported by core\/a and core\/a\/b/);
});

test('the contract is strict, and the committed one matches the tree', (t) => {
  for (const change of [
    { schema: 'x' }, { units: [] }, { units: ['core/b', 'core/a'] }, { units: ['core/a', 'core/a'] },
    { units: ['../a'] }, { units: ['core/A'] }, { linked: ['core/z'] },
    { generator: { repository: 'atto-lang/atto-source.rs', revision: 'main' } },
  ]) {
    const { root } = repo(t, { 'core/a': 'one\n' }, change);
    assert.throws(() => readContract(root), /E_INTERFACE_CONTRACT/, JSON.stringify(change));
  }
  const expected = readContract(ROOT).units.flatMap((u) => Object.keys(KINDS).map((s) => `stdlib/${u}${s}`)).sort();
  assert.deepEqual(committed(ROOT), expected);
});
