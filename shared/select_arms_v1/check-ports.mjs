// Builds every port of the select-arms lowering and compares them byte for byte
// on the shared corpus and on random programs, valid and damaged.
//   node check-ports.mjs [SEED] [COUNT]
// A port whose toolchain is missing is reported as not run. With CI set, that
// is a failure. CXX selects the C++ compiler.
import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cases} from './corpus.mjs';
import {lowerSelectArmsV1} from './select-arms-v1.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const start = Number(process.argv[2] ?? 1);
let seed = start;
const count = Number(process.argv[3] ?? 5000);
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed >>> 8) / 16777216 * n); };
const pick = list => list[rnd(list.length)];

function expr(type, names, depth) {
  const mine = names.filter(n => n.type === type);
  if (depth <= 0 || rnd(4) === 0) {
    if (mine.length && rnd(4)) return pick(mine).name;
    return type === 'int' ? pick(['0', '1', '7', '-3', '9223372036854775807', '-9223372036854775808', '4_0']) : pick(['true', 'false']);
  }
  const int = () => expr('int', names, depth - 1), bool = () => expr('bool', names, depth - 1);
  if (type === 'int') return pick([
    () => `${int()} ${pick(['+', '-', '*'])} ${int()}`, () => `(${int()})`, () => `-(${int()})`,
    () => `if ${bool()} then ${int()} else ${int()} fi`])();
  return pick([
    () => `${int()} ${pick(['<', '>', '<=', '>=', '==', '!='])} ${int()}`,
    () => `(${bool()} ${pick(['&&', '||', 'and', 'or'])} ${bool()})`, () => `!(${bool()})`,
    () => `if ${bool()} then ${bool()} else ${bool()} fi`,
    ...names.filter(n => n.partial).map(n => () => `selected(${n.name})`)])();
}
function program() {
  const channels = [['a', 'int'], ['b', 'int'], ['p', 'bool'], ['q', 'bool']];
  let text = 'pub susp fnc main(): int {\n', next = 0, names = [];
  const word = () => pick(['when', 'case', 'upon', 'ready', 'once']);
  for (const [c, type] of channels) text += `  val Channel<${type}> ${c} = Channel.new<${type}>(${1 + rnd(3)});\n`;
  // Often a bare `>`, which ends the guard early in every port.
  const guard = before => rnd(3) ? '' : `${before}guard=${pick([() => expr('bool', names, 2), () => `(${expr('bool', names, 2)})`])()}`;
  // The last `;` of a body and the one after `fi` are optional.
  const semi = () => pick([';', ';', '', '', rnd(30) ? '' : ';;']);
  const select = type => {
    let out = 'select' + (rnd(3) ? `<${type}>` : '') + pick(['', '', ' fair', ' first']) + ' {\n';
    for (let i = 1 + rnd(3); i; i--) {
      if (!rnd(2)) {
        const [c, payload] = pick(channels), name = 'x' + next++;
        const intro = pick([word, word, () => `once<count=${1 + rnd(3)}${guard(', ')}>`, () => `case<limit=${1 + rnd(3)}${guard(', ')}>`,
          () => `${word()}<guard=${expr('bool', names, 2)}>`, () => rnd(4) ? word() : 'ready<rl=2>'])();
        out += `    ${intro} ${c} >> val ${name} -> ${expr(type, [...names, {name, type: payload}], 3)};\n`;
        continue;
      }
      const inputs = [...channels].sort(() => rnd(2) - .5).slice(0, 2 + rnd(3));
      const mode = pick(['all', 'any', 'quorum=1', 'quorum=2', 'quorum=3']);
      const partial = mode !== 'all' && mode !== 'quorum=' + inputs.length;
      const bound = inputs.map(([c, payload]) => ({name: 'x' + next++, type: payload, c}));
      const env = bound.map(b => ({name: b.name, type: partial ? 'none' : b.type, partial}));
      let body = '';
      if (partial) {
        const proven = pick(bound), known = env.map(e => e.name === proven.name ? {name: proven.name, type: proven.type} : e);
        // Every way to open and close the condition, and now and then a mix that is refused.
        const [before, open, rest, close] = pick([['', 'then', 'fi', ''], ['', 'do', 'fi', ''], ['do ', 'then', 'fi', ''], ['', 'do', 'else', ' fi'],
          ['', 'do', 'else do', ' fi'], ['', 'then', 'else', ' fi'], rnd(9) ? ['', 'do', 'fi', ''] : ['', pick(['do', 'then']), pick(['else do', 'else\ndo']), ' fi']]);
        body = `{ ${before}if selected(${proven.name}) ${rnd(2) ? '&& ' + expr('bool', [...names, ...known], 1) : ''} ${open} ^ ` +
          `${expr(type, [...names, ...known], 2)}${semi()} ${rest}${rest === 'fi' ? semi() : ''} ^ ${expr(type, [...names, ...env.filter(e => e.name !== proven.name)], 2)}${semi()}${close}${close ? semi() : ''} }`;
      } else body = expr(type, [...names, ...env], 3);
      out += `    ${word()}<${mode}${guard(', ')}>(${bound.map(b => `${b.c} >> val ${b.name}`).join(', ')}) -> ${body};\n`;
    }
    if (rnd(4) === 0) out += `    default: -> ${expr(type, names, 2)};\n`;
    return out + '  }';
  };
  const settle = p => { const name = 'v' + next++; text += `  const ${p.type} ${name} = await ${p.name};\n`; names = [...names, {name, type: p.type}]; };
  const statements = (size, nest) => {
    const pending = [], outer = names;
    for (let i = size; i; i--) {
      const action = rnd(10), type = pick(['int', 'bool']);
      if (action < 3) { const [c, payload] = pick(channels); text += `  ${rnd(2) ? `writech ${c},` : `${c} <<`} ${expr(payload, names, 2)};\n`; }
      else if (action === 3) { const name = 'v' + next++; text += `  const ${type} ${name} = await ${select(type)};\n`; names = [...names, {name, type}]; }
      else if (action === 4) { const name = 'f' + next++; text += `  const Future<${type}> ${name} = ${select(type)};\n`; pending.push({name, type}); }
      else if (action === 5) { if (pending.length) settle(pending.splice(rnd(pending.length), 1)[0]); }
      else if (action === 6) { const name = 'l' + next++; text += `  let ${type} ${name} = ${expr(type, names, 1)};\n`; names = [...names, {name, type, mutable: true}]; }
      else if (action === 7) {
        const to = names.filter(n => n.mutable || !rnd(9));
        if (!to.length) continue;
        const {name, type: t} = pick(to), value = () => rnd(3) ? expr(t, names, 2) : 'await ' + select(t);
        text += `  set ${pick([() => `${name} <- ${value()}`, () => `${name} ${pick(['+=', '-=', '*='])} ${value()}`,
          () => name + pick(['++', '--']), () => pick(['++', '--']) + name])()};\n`;
      } else if (action === 8 && nest && (!pending.length || !rnd(4))) {
        const exit = pick(['break', 'continue']) + ';', c = expr('bool', names, 2);
        text += pick([`  if ${c} then ${exit} fi\n`, `  if ${c} do ${exit} fi\n`, `  if ${c} do ${exit.slice(0, -1)} fi;\n`, `  if ${c} { ${exit.slice(0, -1)} }\n`, `  if ${c} { ${exit} }\n`, `  do if ${c} then ${exit} fi;\n`, `  ${exit}\n`]);
      } else if (nest < 3) {
        const name = 'i' + next++, before = names, kind = rnd(3);
        if (!kind) { text += `  for ${name} in ${expr('int', names, 1)}..${rnd(2) ? '=' : ''}${rnd(3) ? rnd(5) : expr('int', names, 1)} `; names = [...names, {name, type: 'int'}]; }
        else text += kind === 1 ? `  while ${expr('bool', names, 2)} ` : '  loop ';
        const [open, close] = pick([['{', '}'], ['{', '};'], ['do', 'end'], ['do', 'done'], ['do {', '}']]);
        text += open + '\n';
        statements(1 + rnd(5), nest + 1);
        if (kind && rnd(8)) text += `  if ${expr('bool', names, 1)} then break; fi\n`;
        text += close + '\n';
        names = before;
      }
    }
    pending.forEach(settle);
    if (nest) names = outer;
  };
  statements(3 + rnd(8), 0);
  text += `  return ${expr('int', names, 3)};\n}\n`;
  if (rnd(8)) return text;
  const at = rnd(text.length); // one damaged character, or a cut
  return pick([() => text.slice(0, at) + text.slice(at + 1), () => text.slice(0, at),
    () => text.slice(0, at) + pick([...'(){}<>;,:=!&|^-+*0aé\n']) + text.slice(at)])();
}

// Every driver reads NUL-separated programs and writes one NUL-ended answer each.
const work = mkdtempSync(join(tmpdir(), 'select-arms-ports-'));
const put = (name, text) => writeFileSync(join(work, name), text);
const javaDir = join(work, 'java/dev/oreslang/compiler');
mkdirSync(join(work, 'cs')); mkdirSync(javaDir, {recursive: true});
put('port.rs', `#[path = ${JSON.stringify(join(here, 'select_arms_v1.rs'))}]
mod select_arms_v1;
use std::io::{Read, Write};
fn main() {
    let (mut all, mut out) = (vec![], vec![]);
    std::io::stdin().read_to_end(&mut all).unwrap();
    for p in all.split(|b| *b == 0) {
        let (Ok(t) | Err(t)) = select_arms_v1::lower(std::str::from_utf8(p).unwrap());
        out.extend_from_slice(t.as_bytes());
        out.push(0);
    }
    std::io::stdout().write_all(&out).unwrap();
}
`);
put('port.cpp', `#include "select_arms_v1.hpp"
#include <iostream>
#include <iterator>
int main() {
    const std::string all((std::istreambuf_iterator<char>(std::cin)), {});
    for (std::size_t p = 0;;) {
        const auto end = all.find('\\0', p);
        const auto text = std::string_view(all).substr(p, end == std::string::npos ? end : end - p);
        try { std::cout << atto::select_arms_v1::lower(text); }
        catch (const atto::select_arms_v1::Error& e) { std::cout << e.what(); }
        std::cout << '\\0';
        if (end == std::string::npos) return 0;
        p = end + 1;
    }
}
`);
put('java/Port.java', `import dev.oreslang.compiler.SelectArmsV1;
import java.io.PrintStream;
import static java.nio.charset.StandardCharsets.UTF_8;
public class Port {
    public static void main(String[] args) throws Exception {
        var out = new StringBuilder();
        for (String s : new String(System.in.readAllBytes(), UTF_8).split("\\0", -1)) {
            try { out.append(SelectArmsV1.lower(s)); }
            catch (SelectArmsV1.Rejection e) { out.append(e.getMessage()); }
            catch (Throwable t) { out.append("CRASH ").append(t); }
            out.append('\\0');
        }
        new PrintStream(System.out, true, UTF_8).print(out);
        System.out.flush();
    }
}
`);
const sdk = spawnSync('dotnet', ['--version'], {cwd: tmpdir(), encoding: 'utf8'}).stdout?.split('.')[0];
put('cs/port.csproj', `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net${sdk}.0</TargetFramework>
<Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup>
<ItemGroup><Compile Include="${join(here, 'SelectArmsV1.cs')}" /></ItemGroup></Project>
`);
put('cs/Port.cs', `using System.Text;
using var input = new System.IO.MemoryStream();
System.Console.OpenStandardInput().CopyTo(input);
var all = new StringBuilder();
foreach (var s in Encoding.UTF8.GetString(input.ToArray()).Split('\\0'))
{
    try { all.Append(SelectArmsV1.Lower(s)); }
    catch (SelectArmsError e) { all.Append(e.Message); }
    catch (System.Exception e) { all.Append("CRASH ").Append(e); }
    all.Append('\\0');
}
using var output = System.Console.OpenStandardOutput();
output.Write(Encoding.UTF8.GetBytes(all.ToString()));
`);
const run = (command, args, input) => new Promise(done => {
  const child = spawn(command, args, {cwd: work}), out = [];
  let err = '';
  child.on('error', e => done({missing: e.code === 'ENOENT', err: e.message, code: -1}));
  child.stdout.on('data', d => out.push(d)); child.stderr.on('data', d => { err += d; });
  child.on('close', code => done({code, err: err + (code ? Buffer.concat(out).toString().slice(0, 2000) : ''), out: Buffer.concat(out).toString()}));
  child.stdin.on('error', () => {}); child.stdin.end(input ?? '');
});
const ports = {
  rust: {build: ['rustc', '--edition', '2021', '-O', 'port.rs', '-o', 'port-rust'], run: [join(work, 'port-rust')]},
  cpp: {build: [process.env.CXX ?? 'c++', '-std=c++17', '-O1', '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-Wall', '-Wextra', '-Werror', '-I', here, 'port.cpp', '-o', 'port-cpp'], run: [join(work, 'port-cpp')]},
  java: {build: ['javac', '-d', 'java/out', 'java/Port.java', join(here, 'SelectArmsV1.java')], run: ['java', '-cp', 'java/out', 'Port']},
  csharp: {build: ['dotnet', 'build', 'cs/port.csproj', '-c', 'Release', '-o', 'cs-out', '--nologo', '-v', 'q'], run: ['dotnet', 'cs-out/port.dll']},
};
const programs = Object.values(cases).map(c => c.source);
while (programs.length < count) programs.push(program());
const want = programs.map(p => {
  try { return lowerSelectArmsV1(p); } catch (e) { return /^E_SELECT_ARMS_/.test(e.message) ? e.message : 'CRASH ' + e.stack; }
});
const kinds = {};
for (const w of want) { const k = /^E_SELECT_ARMS_(\w+)/.exec(w)?.[1] ?? (w.startsWith('CRASH') ? 'CRASH' : 'lowered'); kinds[k] = (kinds[k] ?? 0) + 1; }
console.log(`seed ${start}: ${programs.length} programs on the JS port`, kinds);
let bad = kinds.CRASH ? 1 : 0;
try {
  await Promise.all(Object.entries(ports).map(async ([name, port]) => {
    const built = await run(port.build[0], port.build.slice(1));
    if (built.missing) { console.log(`${name}: not run, no ${port.build[0]}`); if (process.env.CI) bad++; return; }
    if (built.code) { console.log(`${name}: build failed\n${built.err}`); bad++; return; }
    const result = await run(port.run[0], port.run.slice(1), programs.join('\0'));
    const got = (result.out ?? '').split('\0').slice(0, -1);
    const different = want.flatMap((w, i) => w === got[i] ? [] : [i]);
    for (const i of different.slice(0, 2)) console.log(`${name} differs on\n${programs[i]}\n--- js\n${want[i]}\n--- ${name}\n${got[i]}`);
    console.log(`${name}: ${got.length} answers, ${different.length} differences${result.code ? `, exit ${result.code} ${result.err}` : ''}`);
    if (different.length || got.length !== programs.length || result.code) bad++;
  }));
} finally { rmSync(work, {recursive: true, force: true}); }
if (bad) process.exitCode = 1;
