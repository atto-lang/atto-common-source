import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("../tools/atto-guests/wasm-main.mjs", import.meta.url));
const text = (value) => [value.length, ...Buffer.from(value)];
const section = (id, bytes) => [id, bytes.length, ...bytes];

// A module whose main returns 42. It can import atto.unix_ms, which it never calls.
function program(importsClock) {
  return Buffer.from([
    0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 0, 1, 0x7e]),
    ...(importsClock ? section(2, [1, ...text("atto"), ...text("unix_ms"), 0, 0]) : []),
    ...section(3, [1, 0]),
    ...section(7, [1, ...text("main"), 0, importsClock ? 1 : 0]),
    ...section(10, [1, 4, 0, 0x42, 42, 0x0b]),
  ]);
}

test("the runner can refuse a program that needs a host", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "atto-guests-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const run = (importsClock, ...flags) => {
    const file = join(folder, "main.wasm");
    writeFileSync(file, program(importsClock));
    return spawnSync(process.execPath, [runner, ...flags, file], { encoding: "utf8" });
  };
  assert.equal(run(false).stdout, "42\n");
  assert.equal(run(true).stdout, "42\n");
  assert.equal(run(false, "--no-host").stdout, "42\n");
  const refused = run(true, "--no-host");
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /needs a host: atto\.unix_ms/);
});
