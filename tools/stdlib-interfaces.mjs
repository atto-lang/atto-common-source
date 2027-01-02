#!/usr/bin/env node
// Generated interface files for the shared library.
//
//   node tools/stdlib-interfaces.mjs write --attoc PATH [--root DIR]
//   node tools/stdlib-interfaces.mjs check --attoc PATH [--root DIR]
//   node tools/stdlib-interfaces.mjs link  --attoc-c PATH --runtime DIR [--root DIR]
//
// The units and the compiler commits are in contracts/generated-interfaces-v1.json.
// `attoc` writes every byte; this tool only runs it, compares and compiles.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CONTRACT = 'contracts/generated-interfaces-v1.json';
const CLIENT = 'tests/generated-interfaces/client.c';
export const KINDS = Object.freeze({
  '.attoh': ['--emit-header=atto'],
  '.atto.h': ['--emit-header=c'],
  '.attoabi': ['--emit-abi'],
  '.attoi': ['--emit-interface'],
});
const UNIT = /^(core|alloc|std|actor)(\/[a-z][a-z0-9_]{0,63}){1,2}$/;
const fail = (code, detail) => { throw new Error(`${code}: ${detail}`); };

export function readContract(root) {
  const c = JSON.parse(fs.readFileSync(path.join(root, CONTRACT), 'utf8'));
  if (c.schema !== 'atto.generated.interfaces.v1') fail('E_INTERFACE_CONTRACT', 'unknown schema');
  for (const role of ['generator', 'provider']) {
    if (!/^atto-lang\/[a-z.-]+$/.test(c[role]?.repository) || !/^[0-9a-f]{40}$/.test(c[role]?.revision))
      fail('E_INTERFACE_CONTRACT', `${role} must name a repository and a full commit`);
  }
  for (const list of ['units', 'linked']) {
    const units = c[list];
    if (!Array.isArray(units) || !units.length || !units.every((u) => typeof u === 'string' && UNIT.test(u)))
      fail('E_INTERFACE_CONTRACT', `${list} must list units such as core/cmp`);
    if (units.some((u, i) => i && units[i - 1] >= u)) fail('E_INTERFACE_CONTRACT', `${list} must be sorted and unique`);
  }
  for (const u of c.linked) if (!c.units.includes(u)) fail('E_INTERFACE_CONTRACT', `linked unit ${u} is not in units`);
  return c;
}

/** Every interface file of every unit, as { path: text }. */
export function generate(root, attoc, units) {
  const files = {};
  const owner = new Map();
  for (const unit of units) {
    for (const [suffix, flags] of Object.entries(KINDS)) {
      const run = spawnSync(attoc, [...flags, '--unit', unit, `stdlib/${unit}.atto`], { cwd: root, encoding: 'utf8' });
      if (run.error) fail('E_INTERFACE_COMPILER', run.error.message);
      if (run.status !== 0 || !run.stdout) fail('E_INTERFACE_COMPILER', `${unit}: ${run.stderr.trim() || 'no output'}`);
      files[`stdlib/${unit}${suffix}`] = run.stdout;
    }
    // a/b + c and a + b_c spell the same C symbol. Only a whole-library check can see that.
    for (const { symbol } of JSON.parse(files[`stdlib/${unit}.attoabi`]).functions) {
      if (owner.has(symbol)) fail('E_INTERFACE_SYMBOL', `${symbol} is exported by ${owner.get(symbol)} and ${unit}`);
      owner.set(symbol, unit);
    }
  }
  return files;
}

/** Interface files that exist under stdlib/. */
export function committed(root) {
  return fs.readdirSync(path.join(root, 'stdlib'), { recursive: true })
    .map((p) => `stdlib/${p.split(path.sep).join('/')}`)
    .filter((p) => Object.keys(KINDS).some((s) => p.endsWith(s)))
    .sort();
}

/** Problems between the generated files and the committed ones, one line each. */
export function compare(root, files) {
  const problems = [];
  for (const [file, text] of Object.entries(files)) {
    const at = path.join(root, file);
    if (!fs.existsSync(at)) problems.push(`missing: ${file}`);
    else if (!fs.readFileSync(at).equals(Buffer.from(text))) problems.push(`differs: ${file}`);
  }
  for (const file of committed(root)) if (!Object.hasOwn(files, file)) problems.push(`not generated: ${file}`);
  return problems;
}

function scratch(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atto-interfaces-'));
  try { return body(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Compile every header alone and all together, included twice, as C11 and C++17. */
export function compileHeaders(root, units) {
  const one = (u) => `#include "stdlib/${u}.atto.h"\n`;
  scratch((dir) => {
    const all = units.map(one).join('');
    const sources = [...units.map(one), all + all];
    for (const [compiler, std, ext] of [[process.env.CC ?? 'cc', 'c11', 'c'], [process.env.CXX ?? 'c++', 'c++17', 'cc']]) {
      const paths = sources.map((text, i) => {
        const file = path.join(dir, `${i}.${ext}`);
        fs.writeFileSync(file, text);
        return file;
      });
      execFileSync(compiler, [`-std=${std}`, '-Wall', '-Wextra', '-Werror', '-pedantic-errors', '-fsyntax-only', `-I${root}`, ...paths],
        { stdio: 'inherit' });
    }
  });
}

/** Build the linked units with attoc-c, link the C client against them and run it. */
export function link(root, attocC, runtime, units) {
  scratch((dir) => {
    const objects = units.map((unit) => {
      const out = path.join(dir, `${unit.replaceAll('/', '_')}.c`);
      execFileSync(attocC, ['--emit=c-library', '--unit', unit, '--header', `stdlib/${unit}.atto.h`,
        path.join(root, `stdlib/${unit}.atto`), '-o', out], { stdio: 'inherit' });
      return out;
    });
    const exe = path.join(dir, 'client');
    execFileSync(process.env.CC ?? 'cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic-errors', '-Wmissing-prototypes',
      '-DATTO_RT_NO_MAIN', `-I${root}`, `-I${runtime}`, path.join(root, CLIENT), ...objects, path.join(runtime, 'atto_rt.c'), '-o', exe],
    { stdio: 'inherit' });
    const out = execFileSync(exe, { encoding: 'utf8' });
    if (!/^passed \d+ calls\n$/.test(out)) fail('E_INTERFACE_LINK', `unexpected client output: ${out}`);
    process.stdout.write(`${units.join(', ')}: ${out}`);
  });
}

function main([command, ...rest]) {
  const options = { root: fileURLToPath(new URL('..', import.meta.url)) };
  const allowed = { write: ['attoc'], check: ['attoc'], link: ['attoc-c', 'runtime'] }[command];
  for (let i = 0; allowed && i < rest.length; i += 2) {
    const name = rest[i].replace(/^--/, '');
    if (![...allowed, 'root'].includes(name) || !rest[i + 1]) fail('E_INTERFACE_USAGE', `unexpected ${rest[i]}`);
    options[name] = path.resolve(rest[i + 1]);
  }
  if (!allowed || allowed.some((name) => !options[name]))
    fail('E_INTERFACE_USAGE', 'write|check --attoc PATH, or link --attoc-c PATH --runtime DIR, each with an optional --root DIR');
  const { root } = options;
  const contract = readContract(root);
  if (command === 'link') return link(root, options['attoc-c'], options.runtime, contract.linked);
  const files = generate(root, options.attoc, contract.units);
  if (command === 'write') {
    for (const file of committed(root)) if (!Object.hasOwn(files, file)) fs.rmSync(path.join(root, file));
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text);
  }
  const problems = compare(root, files);
  if (problems.length)
    fail('E_INTERFACE_STALE', `${problems.join('\n  ')}\nRegenerate with: node tools/stdlib-interfaces.mjs write --attoc PATH`);
  compileHeaders(root, contract.units);
  console.log(`${contract.units.length} units, ${Object.keys(files).length} files: up to date, valid C11 and C++17`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
