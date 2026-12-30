import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const obligations = [
  'P01 add overflow iff widened result outside range',
  'P02 subtract overflow iff widened result outside range',
  'P03 negation overflow iff operand is minimum',
  'P04 accepted add preserves mathematical result',
  'P05 accepted subtract preserves mathematical result',
  'P06 division error cases disjoint',
  'P07 substituted divisor never invalid even on rejected paths',
  'P08 accepted division retains original divisor',
  'P09 remainder substituted divisor never zero or min over minus one',
  'P10 accepted non-minus-one remainder retains original divisor',
  'M01 mutant add ignores overflow',
  'M02 mutant subtract uses addition predicate',
  'M03 mutant division substitutes only zero',
  'M04 mutant division substitutes only overflow',
  'M05 mutant remainder substitutes only minus one',
  'R01 valid division reachable',
  'R02 zero division reachable',
  'R03 overflow division reachable',
];
const expected = obligations.flatMap(label => [label, label.startsWith('P') ? 'unsat' : 'sat']).join('\n') + '\n';
export function validateTranscript(output) {
  if (output !== expected) throw new Error('missing, extra, reordered or incorrect solver result');
}
export function validateModel(bytes) {
  if (createHash('sha256').update(bytes).digest('hex') !== '460ffe9878ea2fc84e207592fae72f6c0f6b1d455dd5a65e6370daeda25c53cd') {
    throw new Error('unreviewed SMT model bytes');
  }
}
function run(solver, args, input) {
  const r = spawnSync(solver, args, { input, encoding: 'utf8', timeout: 200000, maxBuffer: 65536 });
  if (r.error || r.status !== 0 || r.signal || r.stderr !== '') throw new Error('solver execution failed');
  return r.stdout;
}
// Fixed reviewed model inventory; never derive expected results from untrusted
// solver output or a caller-supplied model.
const gradualModels = Object.freeze({
  'interval-model.smt2': {
    digest: '1a1b82c39fb204c9ff97b5c147ce218e63e9e1c6ce9f0607023ab5c41dcb9ccc',
    labels: ['P01 add','P02 subtract','P03 multiply','P04 negate','P05 division guard','P06 index',
      'M01 omit cross corners','M02 omit signed division overflow','M03 index uses non-strict bound'],
  },
  'gradual-extra.smt2': {
    digest: 'a651979ecd7fa0cb9dad4d99bbc9e5366513e6207b1b84dd21052f4a2c6caae1',
    labels: ['P07 narrowing','P08 half-open slice','P09 checked extent',
      'M04 missing upper narrowing bound','M05 missing slice order','M06 missing extent multiplication bound'],
  },
  'relational-order.smt2': {
    digest: 'e52ab304572d79dd97eea4e3ab9ae273bd965080cb33aff2550e2f24e8a2e498',
    labels: ['P01 nonnegative strict bound','P02 transitive strict bound','P03 false greater-equal edge',
      'P04 strict cycle inconsistent','M01 missing nonnegative guard','M02 nonstrict endpoint','M03 stale length identity',
      'P05 identical operands subtract to zero','P06 ordered nonnegative difference fits',
      'P07 ordered nonpositive difference fits','M04 nonpositive operand guard admits zero minus min',
      'M05 missing ordering permits underflow'],
  },
  'loop-induction.smt2': {
    digest: 'fdbc77ad7c11e5c86d398a01b55fe2131818f9631235605203ae68b665f6c33d',
    labels: ['P01 initialization establishes invariant','P02 guarded access in bounds',
      'P03 guarded update cannot overflow','P04 invariant preserved on backedge',
      'P05 exit equals length','P06 ranking decreases and stays nonnegative',
      'M01 missing nonnegative invariant','M02 nonstrict guard permits overflow',
      'M03 stale length invalidates access','M04 stride two invalidates backedge',
      'R01 nonempty guarded iteration reachable','R02 empty exit reachable'],
  },
  'modular-call.smt2': {
    digest: 'c0ccf51bd93cbf2a23e12ba5262d141fc287baca4c3694889430c67e402ac257',
    labels: ['P01 caller guard establishes callee precondition','P02 callee checked increment is representable',
      'P03 callee establishes postcondition','P04 caller decrement is representable',
      'P05 composition preserves original input','M01 weakened call guard admits overflow',
      'M02 stale argument does not establish precondition','M03 range only postcondition loses result identity',
      'M04 missing return range permits decrement overflow','R01 contract has a successful boundary call',
      'R02 rejected caller guard reachable'],
  },
});
function gradualSpec(name) {
  if (!Object.hasOwn(gradualModels,name)) throw Error('unknown gradual model');
  return gradualModels[name];
}
export function validateGradualModel(name,bytes) {
  if (createHash('sha256').update(bytes).digest('hex') !== gradualSpec(name).digest)
    throw Error('unreviewed gradual SMT model bytes');
}
export function validateGradualTranscript(name,output) {
  const wanted=gradualSpec(name).labels.flatMap(label=>[label,label.startsWith('P')?'unsat':'sat']).join('\n')+'\n';
  if (output!==wanted) throw Error('incorrect gradual solver result');
}
function checkedVersion(solver) {
  const version=run(solver,['-version']);
  if (!/^Z3 version 4\.13\.3(?:\.0)?(?: - [^\r\n]+)?\r?\n$/.test(version))
    throw Error('expected Z3 version 4.13.3');
  return version;
}
function replayGradual(solver) {
  const models=Object.keys(gradualModels).map(name=>{
    const bytes=readFileSync(new URL('./'+name,import.meta.url));
    validateGradualModel(name,bytes);
    return [name,bytes];
  });
  const version=checkedVersion(solver);
  const transcripts=models.map(([name,bytes])=>{
    const output=run(solver,['-in','-smt2'],bytes);
    validateGradualTranscript(name,output);
    return name+'\n'+output;
  });
  process.stdout.write(version+transcripts.join('')+'MODEL_PROVED_ONLY: 27 UNSAT, 19 mutant SAT, 4 reachability SAT; NOT_COMPILER_CERTIFIED\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--gradual') {
    if (process.argv.length !== 4) throw Error('usage: node replay.mjs --gradual /absolute/path/to/trusted/z3');
    replayGradual(process.argv[3]);
    process.exit(0);
  }
  const solver = process.argv[2] ?? 'z3';
  const model = process.argv[3] ?? fileURLToPath(new URL('./model.smt2', import.meta.url));
  const bytes = readFileSync(model);
  validateModel(bytes);
  const version = run(solver, ['-version']);
  if (!/^Z3 version 4\.13\.3(?:\.0)?(?: - [^\r\n]+)?\r?\n$/.test(version)) throw new Error('expected Z3 version 4.13.3');
  const output = run(solver, ['-in', '-smt2'], bytes);
  validateTranscript(output);
  process.stdout.write(version + output + 'MODEL_PROVED: 10 UNSAT, 5 mutant SAT, 3 reachability SAT\n');
}
