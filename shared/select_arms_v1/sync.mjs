// Copies this directory's files to the compilers that vendor them.
//   node sync.mjs ROOT [--check]
// ROOT holds the compiler checkouts, each named atto-source.NAME or NAME.
// --check changes nothing and fails when a copy differs.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {copies} from './copies.mjs';

const [root, flag] = process.argv.slice(2);
if (!root || (flag && flag !== '--check')) throw Error('usage: node sync.mjs ROOT [--check]');
let stale = 0, seen = 0;
for (const [name, files] of Object.entries(copies)) {
  const repo = [`atto-source.${name}`, name].map(n => join(root, n)).find(existsSync);
  if (!repo) { console.log(`${name}: no checkout`); continue; }
  for (const [from, to] of files) {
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
