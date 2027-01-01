// Compares every compiler's published copies with the files here.
//   node check-copies.mjs [BASE]
// BASE is where the repositories are, by default https://github.com/atto-lang.
// Only file hashes are fetched, from each default branch. Exit codes:
//   0 every copy matches   3 a copy differs or is missing   1 the check broke
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {copies} from './copies.mjs';

// Compilers whose first copy is still in review. Having no copies at all is
// reported, not failed. Remove a name once its copies are on the main branch.
const unmerged = new Set(['java', 'graal', 'net']);

const base = process.argv[2] ?? 'https://github.com/atto-lang';
const run = promisify(execFile);
const blob = file => {
  const bytes = readFileSync(new URL(file, import.meta.url));
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
};

async function published(name, paths, dir) {
  const git = async (...args) => (await run('git', args, {timeout: 120_000})).stdout;
  const repo = join(dir, name);
  await git('clone', '-q', '--bare', '--depth=1', '--filter=blob:none', `${base}/atto-source.${name}`, repo);
  const tree = await git('-C', repo, 'ls-tree', 'HEAD', '--', ...paths);
  // Each line is "MODE blob HASH<tab>PATH".
  const found = new Map(tree.split('\n').filter(Boolean).map(line => {
    const [meta, path] = line.split('\t');
    return [path, meta.split(' ')[2]];
  }));
  return {found, head: (await git('-C', repo, 'rev-parse', '--short=12', 'HEAD')).trim()};
}

const dir = mkdtempSync(join(tmpdir(), 'select-copies-'));
try {
  // Wait for every clone, so that cleanup never races one still running.
  const settled = await Promise.allSettled(Object.entries(copies).map(async ([name, files]) => {
    const {found, head} = await published(name, files.map(([, to]) => to), dir);
    const bad = files.filter(([from, to]) => found.get(to) !== blob(from))
      .map(([, to]) => `${found.has(to) ? 'differs' : 'missing'} ${to}`);
    return {name, head, total: files.length, bad, waiting: unmerged.has(name) && found.size === 0};
  }));
  const broken = settled.filter(r => r.status === 'rejected').map(r => r.reason);
  for (const e of broken) console.error((e.stderr || e.message).trim());
  const results = settled.filter(r => r.status === 'fulfilled').map(r => r.value);
  let checked = 0, stale = 0, waiting = 0;
  for (const r of results) {
    const state = r.waiting ? 'not merged yet' : r.bad.length ? 'STALE' : 'ok';
    console.log(`${r.name} ${r.head}: ${state}`);
    if (r.waiting) { waiting++; continue; }
    checked += r.total;
    stale += r.bad.length;
    for (const line of r.bad) console.log(`  ${line}`);
    if (unmerged.has(r.name)) console.log(`  now has copies: remove '${r.name}' from unmerged in check-copies.mjs`);
  }
  console.log(`${checked} copies checked, ${stale} stale, ${waiting} compilers not merged yet`);
  if (broken.length) console.log(`${broken.length} compilers could not be read`);
  process.exitCode = broken.length ? 1 : stale ? 3 : 0;
} finally {
  rmSync(dir, {recursive: true, force: true});
}
