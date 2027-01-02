// `import module x from y` may only name a module that y declares (atto-spec
// language/static-imports-v2.md). A file without one is imported with `import namespace`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';

const MODULE_IMPORT = /^\s*import module (\w+)(?: as \w+)? from ["']?(?:atto\.)?((?:core|alloc|std|actor)[./][\w./]+?)["']?;/;
const declares = (source, name) => new RegExp(`^\\s*(?:pub )?define (?:pub )?module ${name}\\b`, 'm').test(source);

/** The imports in `text` that name a module which the library file does not declare. */
function wrongImports(text, unit) {
  return text.split('\n').flatMap((line, index) => {
    const found = MODULE_IMPORT.exec(line);
    if (!found) return [];
    const source = unit(found[2].replace(/\.atto$/, '').replaceAll('.', '/'));
    return source === null || declares(source, found[1]) ? [] : [`${index + 1}: ${line.trim()}`];
  });
}

test('library files, test programs and documents import only modules that exist', () => {
  const files = execFileSync('git', ['ls-files', 'stdlib', 'tests/fixtures', 'benchmarks', 'docs'], { encoding: 'utf8' })
    .split('\n').filter(name => /\.(atto|md)$/.test(name) && fs.existsSync(name));
  assert.ok(files.length > 300);
  const unit = name => fs.existsSync(`stdlib/${name}.atto`) ? fs.readFileSync(`stdlib/${name}.atto`, 'utf8') : null;
  const wrong = files.flatMap(name => wrongImports(fs.readFileSync(name, 'utf8'), unit).map(line => `${name}:${line}`));
  assert.deepEqual(wrong, []);
});

test('the check finds a module that is not declared, in every spelling', () => {
  const unit = name => ({ 'core/num': 'define module num as\nend\n', 'core/unicode': 'pub fnc width(): int { return 1; }\n' })[name] ?? null;
  for (const source of ['core.unicode', '"core.unicode"', "'core/unicode'", '"atto.core/unicode.atto"'])
    assert.equal(wrongImports(`import module unicode from ${source};`, unit).length, 1, source);
  for (const line of ['import module num from core.num;', 'import namespace unicode from core.unicode;',
    'import module num as n from "atto.core/num";', 'import module own from "./own.atto";'])
    assert.deepEqual(wrongImports(line, unit), [], line);
  assert.equal(wrongImports('import module other from core.num;', unit).length, 1);
});
