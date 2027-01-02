// Runs every program in GUIDE.md and checks what the guide says about it.
//   node check-guide.mjs --js PATH_TO_ATTO_SOURCE_JS
//   node check-guide.mjs COMMAND [ARGS...]     the file path is appended
// Each ```atto block must be followed by "Returns `N`." or by "Refused:" and the
// exact message in a ```text block.
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lowerSelectArmsV1} from './select-arms-v1.mjs';

const [command, ...args] = process.argv.slice(2);
if (!command) throw Error('usage: node check-guide.mjs --js PATH | COMMAND [ARGS...]');
const guide = readFileSync(new URL('GUIDE.md', import.meta.url), 'utf8');
const line = at => guide.slice(0, at).split('\n').length;
const programs = [...guide.matchAll(/^```atto\n([^]*?)^```\n/gm)].map(m => {
  const after = guide.slice(m.index + m[0].length);
  const want = /^\n(?:Returns `(-?\d+)`\.|Refused:\n\n```text\n(.+)\n```)\n/.exec(after);
  if (!want) throw Error(`GUIDE.md:${line(m.index)}: no result after this program`);
  return {at: line(m.index), source: m[1], value: want[1], message: want[2]};
});
if (programs.length < 5) throw Error('the guide lost its programs');

const dir = mkdtempSync(join(realpathSync(tmpdir()), 'select-guide-'));
let runJs;
if (command === '--js') {
  const js = realpathSync(resolve(args[0]));
  const {compileProgramV2} = await import(pathToFileURL(join(js, 'src/program-v2.mjs')));
  runJs = async (source, file) => {
    let lowered;
    try { lowered = lowerSelectArmsV1(source); } catch (e) { return {status: 1, stdout: '', stderr: e.message}; }
    writeFileSync(`${file}.mjs`, compileProgramV2(lowered));
    return {status: 0, stdout: String((await import(pathToFileURL(`${file}.mjs`))).main()), stderr: ''};
  };
}
let failed = 0;
for (const p of programs) {
  const file = join(dir, `line-${p.at}.atto`);
  writeFileSync(file, p.source);
  const r = runJs ? await runJs(p.source, file) : spawnSync(command, [...args, file], {encoding: 'utf8', timeout: 120_000});
  const ok = p.message ? r.status !== 0 && r.stdout === '' && r.stderr?.includes(p.message)
    : r.status === 0 && r.stdout.trim() === p.value;
  if (ok) continue;
  failed++;
  console.error(`GUIDE.md:${p.at}: the guide says ${p.message ?? p.value}\n  got ${r.status} ${(r.stdout ?? '').trim()} ${(r.stderr || r.error?.message || '').trim()}`);
}
rmSync(dir, {recursive: true});
console.log(`guide: ${programs.length - failed}/${programs.length} programs do what it says`);
process.exitCode = failed ? 1 : 0;
