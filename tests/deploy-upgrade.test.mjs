// Host reference for stdlib/core/deploy_upgrade.atto and its vectors. Whole
// schemas are also compared with a model that only asks where each new value
// comes from, and mail with a mailbox simulation.
// Regenerate the vectors with: node tests/deploy-upgrade.test.mjs --write
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import test from 'node:test';

const FILE = new URL('../contracts/v1/hot-deploy/upgrade-vectors-v1.txt', import.meta.url);
// A file of its own: backends refuse a rule name they do not know.
const WAIT_FILE = new URL('../contracts/v1/hot-deploy/upgrade-wait-vectors-v1.txt', import.meta.url);
// Again its own file, because LLVM's test compares the whole file above.
const CLEANUP_FILE = new URL('../contracts/v1/hot-deploy/upgrade-cleanup-vectors-v1.txt', import.meta.url);
const RESTORE_FILE = new URL('../contracts/v1/hot-deploy/upgrade-restore-vectors-v1.txt', import.meta.url);
const CARRY = 0, INITIALIZE = 1, UNSOURCED = 2, REMOVED = 3, RETYPED = 4;
const REFUSED = 0, KEEP_HEAP = 1, UPGRADE = 2, DOWNGRADE = 3, DERIVED = 4;
const SWITCH = 0, WAIT = 1, STAY = 2, CANCEL = 3;
const ADMIT = 0, FULL = 1, CLOSED = 2;
const EXACT = 1, CARRIED = 2, REFUSE = 3, BUSY = 4;
const BIT = [0, 1];

const first = (rules, otherwise) => rules.find(([hit]) => hit)?.[1] ?? otherwise;
const rules = {
  image: ([fields, slots, control, flags]) =>
    Number(fields > 0 && fields <= slots && slots < 4097 && control !== 0 && [0, 1].includes(flags)),
  seam: ([pa, ca, fa, pb, cb, fb]) => Number(pa === pb && ca === cb && fa + fb === 0),
  heap: ([sa, na, ca, sb, nb, cb]) => Number(String([sa, na, ca]) === String([sb, nb, cb])),
  old: ([inNew, sameType]) => first([[!inNew, REMOVED], [!sameType, RETYPED]], CARRY),
  new: ([inOld, constant]) => first([[inOld, CARRY], [constant, INITIALIZE]], UNSOURCED),
  plan: ([seam, heap, up, down, derivable]) =>
    first([[!seam, REFUSED], [heap, KEEP_HEAP], [up, UPGRADE], [down, DOWNGRADE], [derivable, DERIVED]], REFUSED),
  return: ([back]) => Number([KEEP_HEAP, UPGRADE, DOWNGRADE].includes(back)),
  traffic: ([now, next, back]) => {
    const inRange = [now, next].every(bps => bps >= 0 && bps <= 10000);
    return Number(inRange && (back === 1 || (next >= now && next % 10000 === 0)));
  },
  failure: ([kept, image]) => Number(kept === image),
  mail: ([old, elapsed, limit]) =>
    first([[Math.min(old, elapsed, limit) < 0, STAY], [old === 0, SWITCH], [elapsed >= limit, STAY]], WAIT),
};

const product = (...lists) => lists.reduce((rows, list) => rows.flatMap(row => list.map(v => [...row, v])), [[]]);
const inputs = {
  image: product([-1, 0, 1, 2, 4096, 4097], [-1, 0, 1, 2, 4096, 4097], [-1, 0, 1], [-1, 0, 1, 2]),
  seam: product([7, 8], [7, 8], BIT, [7, 8], [7, 8], BIT),
  heap: product([1, 2], [1, 2], [1, 2], [1, 2], [1, 2], [1, 2]),
  old: product(BIT, BIT),
  new: product(BIT, BIT),
  plan: product(BIT, BIT, BIT, BIT, BIT),
  return: product([-1, 0, 1, 2, 3, 4, 5]),
  traffic: product([-1, 0, 1, 9999, 10000, 10001], [-1, 0, 1, 9999, 10000, 10001], BIT),
  failure: product([-1, 0, 1], [-1, 0, 1]),
  mail: product([-1, 0, 1, 2], [-1, 0, 1, 4, 5], [-1, 0, 1, 5]),
};

const HEADER = `# Atto hot-upgrade vectors v1 (stdlib/core/deploy_upgrade.atto).
# Image a is the running one, b the candidate. Booleans are 0 and 1.
# image fields slots control flags valid
# seam protocol_a control_a flags_a protocol_b control_b flags_b compatible
# heap schema_a fields_a slots_a schema_b fields_b slots_b kept
# old in_new same_type result
# new in_old has_constant result
#   result: 0 CARRY, 1 INITIALIZE, 2 UNSOURCED, 3 REMOVED, 4 RETYPED
# plan seam keeps_heap upgrade_from downgrade_to derivable result
#   result: 0 REFUSED, 1 KEEP_HEAP, 2 UPGRADE, 3 DOWNGRADE, 4 DERIVED
# return plan_back can_return
# traffic current_bps next_bps can_return allowed
# failure kept_schema image_schema accepted
# mail old_mail elapsed limit result
#   result: 0 SWITCH, 1 WAIT, 2 STAY
# Every Atto backend must match exactly.
`;
const rows = Object.entries(inputs).flatMap(([name, list]) => list.map(v => [name, ...v, rules[name](v)]));
const text = (header, list) => header + list.map(r => r.join(' ')).join('\n') + '\n';
const render = () => text(HEADER, rows);

const WAIT_HEADER = `# Atto hot-upgrade wait vectors v1 (stdlib/core/deploy_upgrade.atto).
# Booleans are 0 and 1.
# wait old_mail running elapsed limit cancel result
#   result: 0 SWITCH, 1 WAIT, 2 STAY, 3 CANCEL
# send old_reads new_reads result
#   result: 0 ADMIT, 1 FULL, 2 CLOSED
# Every Atto backend must match exactly.
`;
const waitRule = ([old, running, elapsed, limit, cancel]) =>
  first([[Math.min(old, running, elapsed, limit) < 0, STAY], [old + running === 0, SWITCH], [elapsed < limit, WAIT], [cancel, CANCEL]], STAY);
const sendRule = ([oldReads, newReads]) => [[CLOSED, FULL], [CLOSED, ADMIT]][oldReads][newReads];
const waitRows = [
  ...product([-1, 0, 1, 2], [-1, 0, 1, 2], [-1, 0, 1, 4, 5], [-1, 0, 1, 5], BIT).map(v => ['wait', ...v, waitRule(v)]),
  ...product(BIT, BIT).map(v => ['send', ...v, sendRule(v)])];

const CLEANUP_HEADER = `# Atto hot-upgrade cleanup vectors v1 (stdlib/core/deploy_upgrade.atto).
# cleanup running elapsed limit result
#   result: 0 SWITCH, 1 WAIT, 2 STAY
# Every Atto backend must match exactly.
`;
const cleanupRule = ([running, elapsed, limit]) =>
  first([[Math.min(running, elapsed, limit) < 0, STAY], [running === 0, SWITCH], [elapsed < limit, WAIT]], STAY);
const cleanupRows = product([-1, 0, 1, 2], [-1, 0, 1, 4, 5], [-1, 0, 1, 5]).map(v => ['cleanup', ...v, cleanupRule(v)]);

const RESTORE_HEADER = `# Atto hot-upgrade restore vectors v1 (stdlib/core/deploy_upgrade.atto).
# Booleans are 0 and 1.
# restore kept changes lose switching on_stable can_return result
#   result: 0 STAY, 1 EXACT, 2 CARRY, 3 REFUSE, 4 BUSY
# Every Atto backend must match exactly.
`;
const restoreRule = ([kept, changes, lose, switching, onStable, canReturn]) => first([
  [Math.min(changes, lose) < 0, REFUSE], [switching, BUSY], [onStable && !(kept && changes), 0], [kept && changes > lose, REFUSE],
  [kept, EXACT], [canReturn, CARRIED]], REFUSE);
const restoreRows = product(BIT, [-1, 0, 1, 2], [-1, 0, 1, 2], BIT, BIT, BIT).map(v => ['restore', ...v, restoreRule(v)]);

if (process.argv.includes('--write')) {
  writeFileSync(RESTORE_FILE, text(RESTORE_HEADER, restoreRows));
  writeFileSync(FILE, render());
  writeFileSync(WAIT_FILE, text(WAIT_HEADER, waitRows));
  writeFileSync(CLEANUP_FILE, text(CLEANUP_HEADER, cleanupRows));
}

test('vectors match the rule table and reach every result', () => {
  assert.equal(readFileSync(FILE, 'utf8'), render());
  const reached = name => [...new Set(rows.filter(r => r[0] === name).map(r => r.at(-1)))].sort();
  assert.deepEqual(reached('plan'), [REFUSED, KEEP_HEAP, UPGRADE, DOWNGRADE, DERIVED]);
  assert.deepEqual([...reached('old'), ...reached('new')].sort(), [CARRY, CARRY, INITIALIZE, UNSOURCED, REMOVED, RETYPED].sort());
  assert.deepEqual(reached('mail'), [SWITCH, WAIT, STAY]);
  for (const name of ['image', 'seam', 'heap', 'return', 'traffic', 'failure']) assert.deepEqual(reached(name), [0, 1], name);
  assert.equal(readFileSync(WAIT_FILE, 'utf8'), text(WAIT_HEADER, waitRows));
  const results = name => [...new Set(waitRows.filter(r => r[0] === name).map(r => r.at(-1)))].sort();
  assert.deepEqual(results('wait'), [SWITCH, WAIT, STAY, CANCEL]);
  assert.deepEqual(results('send'), [ADMIT, FULL, CLOSED]);
  assert.equal(readFileSync(CLEANUP_FILE, 'utf8'), text(CLEANUP_HEADER, cleanupRows));
  assert.deepEqual([...new Set(cleanupRows.map(r => r.at(-1)))].sort(), [SWITCH, WAIT, STAY]);
  assert.equal(readFileSync(RESTORE_FILE, 'utf8'), text(RESTORE_HEADER, restoreRows));
  assert.deepEqual([...new Set(restoreRows.map(r => r.at(-1)))].sort(), [0, EXACT, CARRIED, REFUSE, BUSY]);
});

test('waiting for mail alone under roll back is the mail rule', () => {
  for (const v of inputs.mail) assert.equal(waitRule([v[0], 0, v[1], v[2], 0]), rules.mail(v));
});

// The guest walks the same rows in the same order.
test('the guest expects the checksum of the published results', () => {
  const guest = readFileSync(new URL('./fixtures/guests/deploy_upgrade.atto', import.meta.url), 'utf8');
  for (const [name, list] of [['vectors', rows], ['wait_vectors', waitRows], ['cleanup_vectors', cleanupRows], ['restore_vectors', restoreRows]]) {
    const sum = list.reduce((s, r) => (s * 31 + r.at(-1) + 1) % 1000003, 0);
    assert.match(guest, new RegExp(` ${name}\\(\\) != ${sum} `), `${name} checksum is ${sum}`);
  }
});

// Every schema of up to 2 fields from 2 names, 2 types, constant or not.
const field = product(['x', 'y'], ['int', 'bool'], BIT).map(([name, type, constant]) => ({name, type, constant}));
const schemas = [...field.map(f => [f]), ...product(field, field).filter(([f, g]) => f.name !== g.name)];

function derivable(from, to, rule = rules) {
  const answers = [
    ...from.map(f => { const g = to.find(t => t.name === f.name); return rule.old([Number(!!g), Number(g?.type === f.type)]); }),
    ...to.map(t => rule.new([Number(from.some(f => f.name === t.name)), t.constant]))];
  return answers.every(a => a === CARRY || a === INITIALIZE);
}
// Model: run it on values tagged with their type. No old value may be lost,
// and every new field must hold a value of its own type.
function works(from, to) {
  const old = new Map(from.map(f => [f.name, f.type])), used = new Set();
  return to.every(t => {
    if (old.has(t.name)) { used.add(t.name); return old.get(t.name) === t.type; }
    return t.constant === 1;
  }) && used.size === old.size;
}
const disagreements = rule => product(schemas, schemas).filter(([a, b]) => derivable(a, b, rule) !== works(a, b)).length;

test('field answers add up to a migration that works', () => {
  assert.equal(disagreements(rules), 0);
  const accepted = product(schemas, schemas).filter(([a, b]) => works(a, b)).length;
  assert.ok(accepted > 0 && accepted < schemas.length ** 2);
  const broken = {
    'removal ignored': {...rules, old: v => rules.old(v) === REMOVED ? CARRY : rules.old(v)},
    'type ignored': {...rules, old: v => rules.old(v) === RETYPED ? CARRY : rules.old(v)},
    'missing constant ignored': {...rules, new: () => INITIALIZE},
  };
  for (const [name, rule] of Object.entries(broken)) assert.ok(disagreements(rule) > 0, name);
});

// Mailbox of up to 5 messages; `o` is one the candidate cannot read.
function upgrade(mailbox, limit, rule) {
  const log = [];
  for (let at = 0; ; ++at) {
    const step = rule([[...mailbox.slice(at)].filter(m => m === 'o').length, at, limit]);
    if (step !== WAIT) return {log, rest: mailbox.slice(at), version: step === SWITCH ? 'new' : 'old'};
    log.push(mailbox[at]);
  }
}
function mailProblem(rule) {
  for (let length = 0; length <= 5; ++length) for (const letters of product(...Array(length).fill(['o', 'b'])))
    for (let limit = 0; limit <= 6; ++limit) {
      const mailbox = letters.join(''), needed = mailbox.lastIndexOf('o') + 1;
      const {log, rest, version} = upgrade(mailbox, limit, rule);
      if (log.join('') + rest !== mailbox) return 'lost or reordered mail';
      if (version === 'new' && rest.includes('o')) return 'unreadable mail reached the new version';
      if (version === 'new' && log.length !== needed) return 'switched too late';
      if ((version === 'new') !== (needed <= limit)) return 'wrong version at the limit';
    }
  return null;
}

test('old mail finishes on the old code, or the old version stays', () => {
  assert.equal(mailProblem(rules.mail), null);
  const broken = {
    'switches with old mail left': v => rules.mail(v) === STAY ? SWITCH : rules.mail(v),
    'one tick short': ([old, elapsed, limit]) => rules.mail([old, elapsed + 1, limit]),
    'limit beats an empty queue': v => v[1] >= v[2] ? STAY : rules.mail(v),
  };
  for (const [name, rule] of Object.entries(broken)) assert.notEqual(mailProblem(rule), null, name);
});

// A whole upgrade, with one send after each step. `o` is readable by the old
// version only, `n` by the new one only, `b` by both. One invocation is still
// running for `busy` steps. Once it is cancelled it needs `cleanup` steps to end.
const reads = {o: [1, 0], n: [0, 1], b: [1, 1]};
// Old mail that is left is dropped in the switch, not at the cancel (`dropsAt`).
function wholeUpgrade({mailbox, sends, busy, limit, cancel, cleanup}, wait, send, clean, dropsAt = SWITCH) {
  let queue = [...mailbox], lost = [], at = 0, cancelled = -1;
  const drop = () => {
    lost.push(...queue.filter(m => m === 'o'));
    queue = queue.filter(m => m !== 'o');
  };
  const accepted = [...mailbox], log = [], answers = [];
  for (let asked = 0; asked < 40; ++asked) {
    const old = queue.filter(m => m === 'o').length, running = Number(busy > 0);
    const step = cancelled < 0 ? wait([old, running, at, limit, cancel]) : clean([running, at - cancelled, limit]);
    if (step === SWITCH && cancelled >= 0) drop();
    if (step === SWITCH || step === STAY) return {version: step === SWITCH ? 1 : 0, queue, lost, log, accepted, answers, busy, waited: at};
    if (step === CANCEL && cancelled < 0) {
      cancelled = at;
      if (dropsAt === CANCEL) drop();
      busy = busy && cleanup;
    } else if (cancelled < 0 && queue.includes('o')) log.push(queue.shift());
    busy = Math.max(0, busy - 1);
    if (at < sends.length) {
      const answer = send(reads[sends[at]]);
      answers.push([sends[at], answer]);
      if (answer === ADMIT) { queue.push(sends[at]); accepted.push(sends[at]); }
    }
    ++at;
  }
  return null;
}
const upgrades = product(
  [0, 1, 2, 3].flatMap(n => product(...Array(n).fill(['o', 'b']))), product(['o', 'n', 'b'], ['o', 'n', 'b']), [0, 1, 3], [0, 1, 2, 4], BIT, [1, 2, 4, 9])
  .map(([mailbox, sends, busy, limit, cancel, cleanup]) => ({mailbox, sends, busy, limit, cancel, cleanup}));
const count = list => String(['o', 'n', 'b'].map(m => list.filter(x => x === m).length));
function waitProblem(wait, send, clean = cleanupRule, dropsAt = SWITCH) {
  for (const u of upgrades) {
    const end = wholeUpgrade(u, wait, send, clean, dropsAt);
    if (!end) return 'never ends';
    const {version, queue, lost, log, accepted, answers, busy, waited} = end;
    if (count([...log, ...queue, ...lost]) !== count(accepted)) return 'mail vanished';
    if (!lost.length && String([...log, ...queue]) !== String(accepted)) return 'reordered';
    if (lost.length && !u.cancel) return 'roll back lost mail';
    if (lost.length && version === 0) return 'lost mail without a switch';
    if (log.some(m => !reads[m][0]) || queue.some(m => !reads[m][version])) return 'mail reached a version that cannot read it';
    if (version === 1 && busy) return 'both versions ran at once';
    const inTime = Math.max(u.mailbox.lastIndexOf('o') + 1, u.busy) <= u.limit;
    // Being finished counts even when the time is over, and a cleanup takes at least a step.
    const cleaned = u.busy <= u.limit || u.cleanup <= Math.max(1, u.limit);
    if (version !== Number(inTime || (u.cancel === 1 && cleaned))) return 'wrong version at the limit';
    if (waited > Math.max(2 * u.limit, u.limit + 1)) return 'waited more than twice the limit';
    if (inTime && lost.length) return 'cancelled before the limit';
    for (const [m, answer] of answers) {
      if (m === 'b' && answer !== ADMIT) return 'refused mail that both can read';
      if (m !== 'b' && answer === (reads[m][1] ? CLOSED : FULL)) return 'wrong reason';
    }
  }
  return null;
}

test('a whole upgrade ends, and mail only reaches a version that can read it', () => {
  assert.equal(waitProblem(waitRule, sendRule), null);
  const ends = upgrades.map(u => wholeUpgrade(u, waitRule, sendRule, cleanupRule));
  assert.ok(ends.some(e => e.version === 0) && ends.some(e => e.version === 1) && ends.some(e => e.lost.length));
  const brokenWait = {
    'ignores running invocations': v => waitRule([v[0], 0, ...v.slice(2)]),
    'ignores old mail': v => waitRule([0, ...v.slice(1)]),
    'cancels under roll back': v => waitRule([...v.slice(0, 4), 1]),
    'never cancels': v => waitRule([...v.slice(0, 4), 0]),
    'one tick short': ([o, r, e, l, c]) => waitRule([o, r, e + 1, l, c]),
    'no limit': ([o, r, e, , c]) => waitRule([o, r, e, 99, c]),
    'limit beats being finished': v => v[2] >= v[3] && !v[4] ? STAY : waitRule(v),
  };
  for (const [name, rule] of Object.entries(brokenWait)) assert.notEqual(waitProblem(rule, sendRule), null, name);
  const brokenCleanup = {
    'ignores running invocations': ([, e, l]) => cleanupRule([0, e, l]),
    'no limit': ([r, e]) => cleanupRule([r, e, 99]),
    'no time at all': ([r, e]) => cleanupRule([r, e, 0]),
    'one tick short': ([r, e, l]) => cleanupRule([r, e + 1, l]),
    'counts from the start of the upgrade': ([r, e, l]) => cleanupRule([r, e + l, l]),
    'limit beats being finished': v => v[1] >= v[2] ? STAY : cleanupRule(v),
    'asks upgrade_wait again': v => waitRule([0, ...v, 1]),
  };
  for (const [name, rule] of Object.entries(brokenCleanup)) assert.notEqual(waitProblem(waitRule, sendRule, rule), null, name);
  assert.equal(waitProblem(waitRule, sendRule, cleanupRule, CANCEL), 'lost mail without a switch');
  const brokenSend = {
    'admits everything': () => ADMIT,
    'admits what the old version reads': v => v[0] ? ADMIT : sendRule(v),
    'admits what the new version reads': v => v[1] ? ADMIT : sendRule(v),
    'refuses everything': v => sendRule(v) || FULL,
    'reasons swapped': v => [ADMIT, CLOSED, FULL][sendRule(v)],
  };
  for (const [name, rule] of Object.entries(brokenSend)) assert.notEqual(waitProblem(waitRule, rule), null, name);
});

// One actor: what it has done on each code, and where its state is. 'x' is a change.
const lives = product([0, 1, 2], BIT, BIT, BIT, BIT).map(([changes, proven, back, switching, canReturn]) => ({changes, proven, back, switching, canReturn}));
function restoreProblem(rule) {
  for (const a of lives) for (const lose of [0, 1, 2]) {
    const before = ['old'], now = [...before, ...Array(a.changes).fill('x')];
    const got = rule([Number(!a.proven), a.changes, lose, a.switching, a.back, a.canReturn]);
    if (![0, EXACT, CARRIED, REFUSE, BUSY].includes(got)) return 'no such result';
    if (got === REFUSE || got === BUSY) {
      if ((got === BUSY) !== Boolean(a.switching)) return 'busy for no reason, or the wrong one';
      if (got === REFUSE && !a.proven && a.changes <= lose) return 'refused an allowed loss';
      if (got === REFUSE && a.proven && a.back) return 'refused with nothing to do';
      continue;
    }
    if (a.switching) return 'changed an actor in the middle of a switch';
    const state = got === EXACT ? before : now, lost = now.length - state.length;
    if (got === EXACT && a.proven) return 'restored a state that is gone';
    if (got === CARRIED && !a.canReturn) return 'carried without a way back';
    if (got === 0 && !a.back) return 'left on the new code';
    if (lost > lose) return 'lost too much';
    if (!a.proven && String(state) !== String(before)) return 'not the state from before';
  }
  return null;
}
test('a restore loses no more than allowed, and only an actor without an earlier state keeps the later one', () => {
  assert.equal(restoreProblem(restoreRule), null);
  const broken = {
    'ignores the limit': ([k, c, , ...rest]) => restoreRule([k, c, 9, ...rest]),
    'one change short': ([k, c, l, ...rest]) => restoreRule([k, c, l - 1, ...rest]),
    'always carries': ([, ...rest]) => restoreRule([0, ...rest]),
    'always exact': ([, ...rest]) => restoreRule([1, ...rest]),
    'leaves a carried state': v => v[4] ? 0 : restoreRule(v),
    'does not wait': v => restoreRule([...v.slice(0, 3), 0, ...v.slice(4)]),
    'ignores the way back': v => restoreRule([...v.slice(0, 5), 1]),
  };
  for (const [name, rule] of Object.entries(broken)) assert.notEqual(restoreProblem(rule), null, name);
});
