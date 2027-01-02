// Checks contracts/v1/hot-deploy/actor-code-vectors-v1.txt itself: each edit finds
// its text and names actor types that exist. With ATTO_ACTOR_CODE="COMMAND ARGS", for
// example "attoc-cranelift print-actor-code-v1", a compiler must also give the right
// answer for every case.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

const read = name => readFileSync(new URL(`../contracts/v1/hot-deploy/${name}`, import.meta.url), 'utf8');
const PROGRAM = read('actor-code-program-v1.atto');

function parse(text) {
  const lines = [], cases = [];
  for (const row of text.split('\n')) {
    if (row === '' || row.startsWith('#')) continue;
    const [, word, rest] = /^(\S+) ?(.*)$/s.exec(row);
    const value = rest.replaceAll('\\n', '\n'), last = cases.at(-1);
    if (word === 'line') lines.push(rest);
    else if (word === 'case') cases.push({name: rest, must: [], may: [], edits: []});
    else if (word === 'must' || word === 'may') last[word] = rest.split(' ');
    else if (word === '-') last.edits.push([value]);
    else if (word === '+' && last.edits.at(-1)?.length === 1) last.edits.at(-1).push(value);
    else throw new Error(`not a line of this format: ${row}`);
  }
  return {lines, cases};
}

const {lines, cases} = parse(read('actor-code-vectors-v1.txt'));
const edited = ({name, edits}) => edits.reduce((text, [from, to]) => {
  assert.ok(text.includes(from), `${name}: the program has no ${from}`);
  return text.replaceAll(from, () => to);
}, PROGRAM);
const types = text => [...text.matchAll(/^define (?:serial )?actor (\w+)/gm)].map(found => found[1]);

test('every edit fits the program and names its actor types', () => {
  assert.equal(new Set(cases.map(({name}) => name)).size, cases.length);
  for (const one of cases) {
    const text = edited(one), before = types(PROGRAM), after = types(text);
    assert.ok(one.edits.every(pair => pair.length === 2), one.name);
    assert.equal(text === PROGRAM, one.edits.length === 0, one.name);
    for (const name of [...one.must, ...one.may]) {
      assert.ok(name === 'main' || name === '*' && one.may.includes('*') || before.includes(name) || after.includes(name), `${one.name}: ${name}`);
    }
    for (const name of new Set([...before, ...after])) {
      if (before.includes(name) !== after.includes(name)) assert.ok(one.must.includes(name), `${one.name}: ${name} is only in one program`);
    }
  }
  const names = new Set(types(PROGRAM));
  for (const line of lines) {
    const [kind, first, second] = line.split(' ');
    assert.ok(['takes', 'sends', 'starts'].includes(kind), line);
    assert.ok(names.has(first) || first === '-' && kind !== 'takes', line);
    if (kind !== 'takes') assert.ok(names.has(second), line);
  }
});

const [command, ...args] = (process.env.ATTO_ACTOR_CODE ?? '').split(' ').filter(Boolean);
test('a compiler finds the changed types', {skip: command ? false : 'ATTO_ACTOR_CODE names no compiler'}, async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'atto-actor-code-'));
  try {
    const print = async (text, place) => {
      const source = join(root, String(place), 'program.atto');
      mkdirSync(join(root, String(place)));
      writeFileSync(source, text);
      const {stdout} = await promisify(execFile)(command, [...args, source], {maxBuffer: 1 << 26});
      return stdout.split('\n').filter(Boolean).map(line => line.split('\t'));
    };
    const digests = rows => new Map(rows.filter(([kind]) => kind === 'main' || kind === 'actor')
      .map(row => [row.length === 2 ? 'main' : row[1], row.at(-1)]));
    const first = await print(PROGRAM, 'first'), old = digests(first), wrong = [];
    for (const digest of old.values()) assert.match(digest, /^[0-9a-f]{64}$/);
    assert.deepEqual([...old.keys()].sort(), ['main', ...types(PROGRAM)].sort());
    assert.deepEqual(first.filter(([kind]) => ['takes', 'sends', 'starts'].includes(kind)).map(row => row.join(' ')).sort(), [...lines].sort());
    const waiting = [...cases.entries()];
    await Promise.all(Array.from({length: 3}, async () => {
      for (let next; (next = waiting.shift());) {
        const [place, one] = next;
        const now = digests(await print(edited(one), place));
        const changed = [...new Set([...old.keys(), ...now.keys()])].filter(name => old.get(name) !== now.get(name));
        const missed = one.must.filter(name => !changed.includes(name));
        const extra = one.may.includes('*') ? [] : changed.filter(name => !one.must.includes(name) && !one.may.includes(name));
        if (missed.length || extra.length) wrong.push({case: one.name, missed, extra});
      }
    }));
    assert.deepEqual(wrong, []);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
