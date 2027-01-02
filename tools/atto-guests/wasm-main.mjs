// Host for the rs backends: runs a Wasm module's `main` and prints the value it
// returns. It offers printing and the two clocks; any other import traps.
// With --no-host before the file it offers nothing, and a module that wants
// something is an error. Such a module runs without an operating system.
import fs from 'node:fs';
const noHost = process.argv[2] === '--no-host';
const module = await WebAssembly.compile(fs.readFileSync(process.argv[noHost ? 3 : 2]));
const wanted = WebAssembly.Module.imports(module);
if (noHost && wanted.length > 0) {
  console.error(`needs a host: ${wanted.map(({ module: from, name }) => `${from}.${name}`).join(', ')}`);
  process.exit(1);
}
let memory;
const offered = {
  print_str: (at, length) => fs.writeSync(1, new Uint8Array(memory.buffer, at >>> 0, length >>> 0)),
  print_newline: () => fs.writeSync(1, '\n'),
  monotonic_ns: () => process.hrtime.bigint(),
  unix_ms: () => BigInt(Date.now()),
};
const imports = {};
for (const { module: from, name, kind } of wanted) {
  if (kind !== 'function') throw new Error(`unsupported ${kind} import ${from}.${name}`);
  const host = from === 'atto' && Object.hasOwn(offered, name) ? offered[name] : undefined;
  (imports[from] ??= {})[name] = host ?? (() => { throw new Error(`guest called host import ${from}.${name}`); });
}
const { exports } = await WebAssembly.instantiate(module, imports);
memory = exports.memory;
console.log(String(exports.main()));
