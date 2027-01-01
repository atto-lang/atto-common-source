// Compares the static lowering with the JS live-select runtime.
//   node check-live.mjs PATH_TO_ATTO_SOURCE_JS [SEED] [COUNT]
// Random programs in the syntax both accept are (1) lowered here and evaluated
// and (2) compiled with --live-select-v1's compiler and run against real
// channels. A program the lowering accepts must return the same value. One it
// rejects as never ready or blocking must not finish in the runtime either.
import {mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lowerSelectArmsV1} from './select-arms-v1.mjs';

const js = realpathSync(resolve(process.argv[2] ?? '.'));
const count = Number(process.argv[4] ?? 1500);
let state = Number(process.argv[3] ?? 1) >>> 0 || 1;
const {compileLiveSelectV1} = await import(pathToFileURL(join(js, 'src/live-select-compiler-v1.mjs')));
const {compileProgramV2} = await import(pathToFileURL(join(js, 'src/program-v2.mjs')));
const rand = n => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % n; };
const pick = list => list[rand(list.length)];

function program() {
  const chans = Array.from({length: 2 + rand(3)}, (_, i) => ({name: 'c' + i, bool: rand(4) === 0, cap: 1 + rand(3)}));
  const lines = chans.map(c => `val Channel<${c.bool ? 'bool' : 'int'}> ${c.name} = Channel.new<${c.bool ? 'bool' : 'int'}>(${c.cap});`);
  const write = () => { const c = pick(chans); lines.push(`writech ${c.name}, ${c.bool ? pick(['true', 'false']) : rand(100)};`); };
  const pending = [], results = [];
  let binding = 0;
  const arms = () => Array.from({length: 1 + rand(3)}, () => {
    const word = pick(['case', 'when', 'upon', 'ready', 'once']);
    const size = rand(2) ? 1 : 2 + rand(chans.length - 1);
    const from = [...chans].sort(() => rand(2) - 0.5).slice(0, size).map(c => ({...c, local: 'x' + binding++}));
    const receives = from.map(c => `${c.name} >> val ${c.local}`).join(', ');
    const use = c => c.bool ? `if ${c.local} then return ${rand(50)}; fi return ${50 + rand(50)};` : `return ${c.local} + ${rand(50)};`;
    if (size === 1) return from[0].bool || rand(2) ? `${word} ${receives} -> { ${use(from[0])} }` : `${word} ${receives} -> ${from[0].local} - ${rand(9)}`;
    const quorum = 1 + rand(size);
    const mode = pick(['all', 'any', `quorum=${quorum}`]);
    if (mode === 'all' || quorum === size && mode !== 'any') return `${word}<${mode}>(${receives}) -> { ${use(pick(from))} }`;
    const body = from.slice(0, 1 + rand(size)).map(c =>
      c.bool ? `if selected(${c.local}) then ${use(c)} fi` : `if selected(${c.local}) then return ${c.local} + ${rand(50)}; fi`).join(' ');
    return `${word}<${mode}>(${receives}) -> { ${body} return ${100 + rand(50)}; }`;
  }).join(pick(['; ', ', '])) + pick(['', ';']);
  for (let n = 0; n < 2 + rand(7); n++) {
    const action = rand(5);
    if (action < 3) write();
    else if (action === 3 && results.length + pending.length < 4) {
      const f = 'f' + n; pending.push(f);
      lines.push(`const Future<int> ${f} = select<int> { ${arms()} };`);
    } else if (pending.length) {
      const r = 'r' + n; results.push(r);
      lines.push(`const int ${r} = await ${pending.splice(rand(pending.length), 1)[0]};`);
    }
  }
  for (const f of pending) { results.push('r' + f); lines.push(`const int r${f} = await ${f};`); }
  if (!results.length) { results.push('r'); lines.push(`const int r = await select<int> { ${arms()} };`); }
  return `pub susp fnc main(): int {\n  ${lines.join('\n  ')}\n  return ${results.join(' + ')};\n}\n`;
}

const work = mkdtempSync(join(js, '.select-arms-live-'));
let serial = 0;
async function execute(esm) {
  const path = join(work, serial++ + '.mjs');
  writeFileSync(path, esm);
  const {main} = await import(pathToFileURL(path));
  return String(await main());
}
const tally = {}, failures = [];
const stop = Date.now() + 55_000;
try {
  for (let n = 0; n < count && Date.now() < stop; n++) {
    const source = program();
    let lowered, kind = 'ACCEPTED', wanted, live;
    try { lowered = lowerSelectArmsV1(source); } catch (e) { kind = /^E_SELECT_ARMS_(\w+)/.exec(e.message)?.[1] ?? 'CRASH ' + e.message; }
    if (lowered) wanted = await execute(compileProgramV2(lowered));
    try { live = await execute(compileLiveSelectV1(source)); } catch (e) { live = 'error ' + e.message; }
    const same = lowered ? wanted === live : live.startsWith('error ') || !['NEVER_READY', 'WOULD_BLOCK'].includes(kind);
    const key = `${kind} ${live.startsWith('error ') ? live.slice(6).replace(/ at \d+:\d+$/, '') : 'live-value'}`;
    tally[key] = (tally[key] ?? 0) + 1;
    if (!same || kind.startsWith('CRASH')) failures.push({kind, wanted, live, source});
  }
} finally { rmSync(work, {recursive: true, force: true}); }
for (const f of failures.slice(0, 3)) console.log(`DIFFERENT static ${f.wanted ?? f.kind}, live ${f.live}\n${f.source}`);
console.log(`select arms against the live runtime: ${serial} runs, ${failures.length} differences`, tally);
if (failures.length || !tally['ACCEPTED live-value']) process.exitCode = 1;
