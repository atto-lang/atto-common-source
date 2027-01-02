// Compares loops in the static lowering with a small simulator.
//   node check-loops.mjs PATH_TO_ATTO_SOURCE_JS [SEED] [COUNT]
// The simulator shares no code with the pass. Every random statement carries its
// text and what it does to real queues, waiting selects, arm limits and turns.
// An accepted program must return the simulated value on atto-source.js. A
// rejected one must fail in the simulator for the same reason.
import {mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lowerSelectArmsV1} from './select-arms-v1.mjs';

const js = realpathSync(resolve(process.argv[2] ?? '.'));
const count = Number(process.argv[4] ?? 1500);
let state = Number(process.argv[3] ?? 1) >>> 0 || 1;
const {compileProgramV2} = await import(pathToFileURL(join(js, 'src/program-v2.mjs')));
const rand = n => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % n; };
const pick = list => list[rand(list.length)];
const chance = n => rand(n) === 0;

class Stop extends Error {}
let world, serial;
const tick = () => { if (++world.steps > 256) throw new Stop('LIMIT'); };
function offer(wait) {
  if (wait.done) return;
  const {node, home, off} = wait, n = node.arms.length;
  for (let k = 0; k < n; k++) {
    const i = ((node.first ? 0 : home.turn) + k) % n, arm = node.arms[i];
    const ready = arm.from.filter(c => world.queues[c].length).slice(0, arm.take);
    if (off[i] || home.wins[i] >= arm.limit || ready.length < arm.take) continue;
    home.wins[i]++;
    home.turn = i + 1;
    const got = Object.fromEntries(ready.map(c => [c, world.queues[c].shift()]));
    wait.done = {value: arm.value(got, wait.vars)};
    return;
  }
  if (node.fallback !== null && wait.fresh) wait.done = {value: node.fallback};
}
function start(node, vars, home) {
  if (!home.has(node)) home.set(node, {turn: 0, wins: node.arms.map(() => 0)});
  const wait = {node, home: home.get(node), vars: {...vars}, off: node.arms.map(arm => !arm.on(vars)), done: null, fresh: true};
  offer(wait);
  wait.fresh = false;
  world.waits.push(wait);
  return wait;
}
function settle(wait) {
  if (wait.done) return wait.done.value;
  throw new Stop(wait.node.arms.every((arm, i) => wait.off[i] || wait.home.wins[i] >= arm.limit) ? 'EXHAUSTED' : 'NEVER_READY');
}

const names = ['a', 'b', 'c'];
function value(vars) {
  const k = rand(5), v = pick(vars);
  return chance(3) ? {text: String(k), run: () => k} : {text: `${v} + ${k}`, run: env => env[v] + k};
}
// A guard: its text, and whether it holds for the values at the select.
function guard(vars) {
  const v = pick(vars), k = rand(12);
  return pick([{text: `${v} < ${k}`, on: env => env[v] < k}, {text: `(${v} > ${k})`, on: env => env[v] > k},
    {text: `${v} != ${k}`, on: env => env[v] !== k}, {text: `!(${v} >= ${k})`, on: env => !(env[v] >= k)}]);
}
function select(vars) {
  const arms = Array.from({length: 1 + rand(3)}, () => {
    const size = chance(3) ? 2 + rand(2) : 1, word = pick(['case', 'when', 'upon', 'ready', 'once']);
    const from = [...names].sort(() => rand(2) - 0.5).slice(0, size), x = from.map(() => 'x' + serial++);
    const key = word === 'once' ? 'count' : 'limit', bound = chance(3) ? 1 + rand(3) : 0;
    const limit = bound || (word === 'once' ? 1 : Infinity), policy = bound ? [`${key}=${bound}`] : [];
    const g = chance(4) ? guard(vars) : null, on = g ? g.on : () => true;
    if (g) policy.push(`guard=${g.text}`);
    const list = from.map((c, i) => `${c} >> val ${x[i]}`).join(', '), extra = value(vars);
    const wrap = () => policy.length ? `<${policy.join(', ')}>` : '';
    if (size === 1) return {from, take: 1, limit, on, text: `${word}${wrap()} ${list} -> ${x[0]} + ${extra.text}`,
      value: (got, env) => got[from[0]] + extra.run(env)};
    const mode = pick(['all', 'any', 'quorum=2']), take = mode === 'all' ? size : mode === 'any' ? 1 : 2;
    policy.splice(rand(policy.length + 1), 0, mode);
    if (take === size) return {from, take, limit, on, text: `${word}${wrap()}(${list}) -> ${x.join(' + ')}`,
      value: got => from.reduce((n, c) => n + got[c], 0)};
    return {from, take, limit, on, text: `${word}${wrap()}(${list}) -> { ${x.map((n, i) => `if selected(${n}) ${pick(['then', 'do'])} ^ ${n} + ${i}${pick(['; fi', ' fi;', ' fi', '; fi;'])}`).join(' ')} ^ 99${pick([';', ''])} }`,
      value: got => { const i = from.findIndex(c => c in got); return got[from[i]] + i; }};
  });
  const policy = pick(['', '', ' fair', ' first']), fallback = chance(2) ? 50 + rand(9) : null;
  const parts = arms.map(a => a.text).concat(fallback === null ? [] : [`default: -> ${fallback}`]);
  return {arms, first: policy === ' first', fallback, text: `select<int>${policy} { ${parts.join('; ')}; }`};
}
// A block is a list of {text, run(env, home)}. `run` returns 'break' or 'continue'.
function block(vars, depth, inLoop, size) {
  const out = [], pending = [], own = [...vars];
  const add = (text, run) => out.push({text, run: (env, home) => { tick(); return run(env, home); }});
  const settleOne = () => {
    const f = pending.splice(rand(pending.length), 1)[0];
    add(`set total += await ${f};`, env => { env.total += settle(env[f]); });
  };
  const write = () => { const c = pick(names), v = value(own); add(`${c} << ${v.text};`, env => {
      const q = world.queues[c], n = v.run(env);
      if (q.length >= world.caps[c]) throw new Stop('WOULD_BLOCK');
      q.push(n);
      for (const w of world.waits) offer(w);
    }); };
  // Feed the selects, or most programs end at the first one.
  for (let n = inLoop ? 1 + rand(3) : 4; n; n--) write();
  for (let n = 0; n < size; n++) {
    const action = rand(14) % 12;
    if (action < 2) write();
    else if (action < 7) { const s = select(own), by = pick(['<-', '+=']); add(`set total ${by} await ${s.text};`, (env, home) => {
      const got = settle(start(s, env, home));
      env.total = by === '<-' ? got : env.total + got;
    }); }
    else if (action === 7) { const s = select(own), f = 'f' + serial++; pending.push(f);
      add(`const Future<int> ${f} = ${s.text};`, (env, home) => { env[f] = start(s, env, home); }); }
    else if (action === 8) { const v = 'v' + serial++, e = value(own); add(`const int ${v} = ${e.text};`, env => { env[v] = e.run(env); }); own.push(v); }
    else if (action === 9 && pending.length) settleOne();
    else if (action === 10 && inLoop && !pending.length) {
      const v = pick(own), k = rand(30), word = pick(['break', 'continue']);
      add(pick([`if ${v} > ${k} then ${word}; fi`, `if ${v} > ${k} do ${word}; fi`, `if ${v} > ${k} do ${word} fi;`, `if ${v} > ${k} { ${word}; }`, `do if ${v} > ${k} then ${word}; fi;`]), env => env[v] > k ? word : '');
    } else if (depth) {
      const kind = pick(['for', 'while', 'loop']), i = 'i' + serial++, low = rand(3), high = rand(5), last = chance(2);
      if (kind !== 'for') add(`let ${i} = 0;`, env => { env[i] = 0; });
      const body = block([...own, i], depth - 1, true, 2 + rand(4));
      if (kind !== 'for') body.unshift({text: `set ${i}++;`, run: env => { tick(); env[i]++; }});
      if (kind === 'loop') body.splice(1, 0, {text: `if ${i} > ${high} ${pick(['then', 'do'])} break; fi`, run: env => { tick(); return env[i] > high ? 'break' : ''; }});
      const head = {for: `for ${i} in ${low}..${last ? '=' : ''}${high}`, while: `while ${i} < ${high}`, loop: 'loop'}[kind];
      const [open, close] = pick([['{', '}'], ['do', 'end'], ['do', 'done'], ['do {', '};']]);
      add(`${head} ${open}\n${body.map(s => s.text).join('\n')}\n${close}`, env => {
        const home = new Map(), end = last ? high + 1 : high;
        for (let n = low; kind !== 'for' || n < end; n++) {
          tick();
          if (kind === 'while' && env[i] >= high) return '';
          if (kind === 'for') env[i] = n;
          for (const s of body) { const left = s.run(env, home); if (left === 'break') return ''; if (left) break; }
        }
        return '';
      });
      if (kind !== 'for') own.push(i);
    }
  }
  while (pending.length) settleOne();
  return out;
}

const work = mkdtempSync(join(js, '.select-arms-loops-'));
const tally = {}, failures = [], stop = Date.now() + 55_000;
let ran = 0;
try {
  for (let n = 0; n < count && Date.now() < stop; n++) {
    serial = 0;
    const caps = Object.fromEntries(names.map(c => [c, 4 + rand(20)]));
    const body = block(['total'], 2, false, 3 + rand(8));
    const source = `pub susp fnc main(): int {\n${names.map(c => `val Channel<int> ${c} = Channel.new<int>(${caps[c]});\n`).join('')}let total = 0;
${body.map(s => s.text).join('\n')}\nawait select<int> { default: -> 0; };\nreturn total;\n}\n`;
    world = {caps, queues: Object.fromEntries(names.map(c => [c, []])), waits: [], steps: names.length + 1};
    let want, got, lowered;
    try { const env = {total: 0}, home = {has: () => false, set(k, v) { this.v = v; }, get() { return this.v; }};
      for (const s of body) s.run(env, home);
      tick(); want = String(env.total);
    } catch (e) { if (!(e instanceof Stop)) throw e; want = e.message; }
    try { lowered = lowerSelectArmsV1(source); } catch (e) { got = /^E_SELECT_ARMS_(\w+)/.exec(e.message)?.[1] ?? 'CRASH ' + e.stack; }
    if (lowered) {
      const path = join(work, ran++ + '.mjs');
      writeFileSync(path, compileProgramV2(lowered));
      got = String(await (await import(pathToFileURL(path))).main());
    }
    const kind = /\d/.test(want) ? 'returned' : want;
    tally[kind] = (tally[kind] ?? 0) + 1;
    if (got !== want) failures.push({want, got, source});
  }
} finally { rmSync(work, {recursive: true, force: true}); }
for (const f of failures.slice(0, 2)) console.log(`DIFFERENT simulator ${f.want}, pass ${f.got}\n${f.source}`);
console.log(`select arms loops against the simulator: ${ran} runs, ${failures.length} differences`, tally);
if (failures.length || !tally.returned) process.exitCode = 1;
