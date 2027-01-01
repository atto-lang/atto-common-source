// Copies this directory's files to the compilers that vendor them.
//   node sync.mjs ROOT [--check]
// ROOT holds the compiler checkouts, each named atto-source.NAME or NAME.
// --check changes nothing and fails when a copy differs.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

const rust = {'select_arms_v1.rs': 'src/select_arms_v1.rs'};
const java = {'SelectArmsV1.java': 'src/main/java/dev/oreslang/compiler/SelectArmsV1.java'};
export const copies = {
  c: rust, cranelift: rust, mini: rust, rs: rust, rust,
  llvm: {...rust, 'select_arms_v1.hpp': 'src/main/cpp/oreslang/select_arms_v1.hpp'},
  forge: {'select_arms_v1.hpp': 'compiler/select_arms_v1.hpp'},
  net: {'SelectArmsV1.cs': 'compiler/Atto.Cil.Compiler/SelectArmsV1.cs'},
  java, graal: java,
  js: {'select-arms-v1.mjs': 'src/select-arms-v1.mjs'},
};
const tests = ['corpus.txt', 'check-corpus.mjs'];

const [root, flag] = process.argv.slice(2);
if (!root || (flag && flag !== '--check')) throw Error('usage: node sync.mjs ROOT [--check]');
let stale = 0, seen = 0;
for (const [name, files] of Object.entries(copies)) {
  const repo = [`atto-source.${name}`, name].map(n => join(root, n)).find(existsSync);
  if (!repo) { console.log(`${name}: no checkout`); continue; }
  for (const [from, to] of [...Object.entries(files), ...tests.map(t => [t, `tests/select_arms_v1/${t}`])]) {
    const want = readFileSync(new URL(from, import.meta.url)), path = join(repo, to);
    seen++;
    if (existsSync(path) && readFileSync(path).equals(want)) continue;
    stale++;
    console.log(`${flag ? 'stale' : 'updated'} ${path}`);
    if (!flag) { mkdirSync(dirname(path), {recursive: true}); writeFileSync(path, want); }
  }
}
console.log(`${seen} copies, ${stale} ${flag ? 'stale' : 'updated'}`);
if (flag && stale) process.exitCode = 1;
