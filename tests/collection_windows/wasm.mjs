import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const [compiler, scratch, ...guests] = process.argv.slice(2);
for (const file of guests) {
  const id = path.basename(file, '.atto');
  const target = path.join(scratch, id + '.wasm');
  const child = spawnSync(compiler, [file, '-o', target]);
  if (child.status !== 0) {
    if (!child.status || child.status === 101) throw new Error(String(child.stderr));
    console.log(id + '\treject\t' + String(child.stderr).replaceAll('\n', ' '));
    continue;
  }
  const module = new WebAssembly.Module(fs.readFileSync(target));
  const guest = new WebAssembly.Instance(module, {}).exports;
  try {
    console.log(id + '\t' + guest.main());
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    const code = Number(guest.panic_code.value);
    console.log(id + '\t' + (code === 10 ? 'bounds' : 'error') + '\t' + code);
  }
}
