// Callable execution-contract reference implementation (Batch 1).
//
// Executable reference for atto-spec #992-#997 / atto-common-source #481.
// This is a shared, backend-independent checker + lowering-plan generator.
// It is NOT a backend code generator: no guest code is emitted here, and no
// backend is qualified by this file. Backends must consume the same IR and
// be qualified by guest execution in atto-platform-conformance.
//
// Semantics (reconciled against atto-spec ch.04, which already ratifies the
// canonical bang capture spellings copy!/copy!!/take!/borrow!/share!):
//  - Permission (max) and obligation (min) are independent. A consuming
//    callable has max <= 1 (permission); it is NOT an obligation to run.
//  - Invocation start, completion and successful completion are distinct
//    events. The min obligation is checked only on successful exits.
//    Exceptional / cancelled exits discharge the obligation via cleanup,
//    never by counting an invocation.
//  - Exactly-once ([1,1]) is conditional on declared exit paths. Power
//    loss / process death are outside the contract.
//  - Retirement closes admission atomically BEFORE draining leases and
//    dropping captures. Drop is exactly once, including zero-call paths.
//    A second retire() request is a no-op; the drop still happens once.
//  - Verified contracts are erased at lowering: no runtime check is
//    emitted when a static proof exists. Runtime synchronisation is
//    introduced only for concurrent / escaping callables.

export const CAPTURE_MODES = ['copy!', 'copy!!', 'take!', 'borrow!', 'share!'];
export const EXIT_KINDS = ['success', 'exceptional', 'cancelled'];
export const SCHEDULING_MODES = ['single-threaded', 'multithreaded'];

const INF = Infinity;

export function parseInterval(spec) {
  if (typeof spec !== 'string') throw new TypeError('interval must be a string');
  const s = spec.trim();
  for (const digits of s.match(/\d+/g) ?? []) {
    if (!Number.isSafeInteger(Number(digits))) throw new RangeError('unsafe invocation bound');
  }
  const named = {
    never: [0, 0], once: [1, 1], optional: [0, 1],
    many: [0, INF], some: [1, INF],
  };
  if (Object.hasOwn(named, s)) return { min: named[s][0], max: named[s][1], spelling: s };
  let m = /^exactly<(\d+)>$/.exec(s);
  if (m) { const n = Number(m[1]); if (n < 1) throw new RangeError(`exactly<${n}> requires N >= 1`); return { min: n, max: n, spelling: s }; }
  m = /^at_most<(\d+)>$/.exec(s);
  if (m) { const n = Number(m[1]); if (n < 1) throw new RangeError(`at_most<${n}> requires N >= 1`); return { min: 0, max: n, spelling: s }; }
  m = /^between<(\d+),(\d+)>$/.exec(s);
  if (m) { const lo = Number(m[1]), hi = Number(m[2]); if (lo > hi) throw new RangeError(`between<${lo},${hi}> has min > max`); return { min: lo, max: hi, spelling: s }; }
  m = /^\[(\d+),(\d+|\*)\]$/.exec(s);
  if (m) { const lo = Number(m[1]), hi = m[2] === '*' ? INF : Number(m[2]); if (lo > hi) throw new RangeError(`[${m[1]},${m[2]}] has min > max`); return { min: lo, max: hi, spelling: s }; }
  throw new SyntaxError(`unrecognised invocation interval: ${spec}`);
}

export const permission = (iv) => iv.max;
export const obligation = (iv) => iv.min;
export const isConsuming = (iv) => iv.max <= 1;
export const isExactlyOnce = (iv) => iv.min === 1 && iv.max === 1;

/** Check observed counts against a contract for one exit path. */
export function checkCounts(iv, { starts, completions, successfulCompletions, exitKind }) {
  const violations = [];
  if (![starts, completions, successfulCompletions].every(n => Number.isSafeInteger(n) && n >= 0))
    return [{ code: 'invalid-count' }];
  if (!EXIT_KINDS.includes(exitKind)) violations.push({ code: 'unknown-exit-kind', exitKind });
  if (starts > iv.max) violations.push({ code: 'permission-exceeded', starts, max: iv.max });
  if (completions > starts) violations.push({ code: 'completion-without-start', completions, starts });
  if (successfulCompletions > completions) violations.push({ code: 'success-without-completion', successfulCompletions, completions });
  // Obligation applies ONLY on successful exits. Exceptional/cancelled
  // exits are discharged by cleanup, never by counting an invocation.
  if (exitKind === 'success' && successfulCompletions < iv.min) {
    violations.push({ code: 'obligation-unmet-on-success', successfulCompletions, min: iv.min });
  }
  return violations;
}

// ---------------------------------------------------------------------------
// Path-sensitive CFG interval analysis.
// Program: { entry, blocks: { id: { succ: [], calls: [{instance, effect}],
//   exit?: 'success'|'exceptional'|'cancelled' } } }
// effect: 'start' | 'complete' | 'success'. Unknown indirect targets are
// calls with target: 'unknown' and cannot prove exactly-once.
// ---------------------------------------------------------------------------
function zeroState(instances) {
  const s = Object.create(null);
  for (const id of instances) s[id] = { closed: false, activeMin: 0, activeMax: 0, starts: [0, 0], completions: [0, 0], successes: [0, 0] };
  return s;
}
function hull(a, b) {
  const out = Object.create(null);
  for (const id of Object.keys(a)) out[id] = {
    closed: a[id].closed || b[id].closed,
    activeMax: Math.max(a[id].activeMax, b[id].activeMax),
    activeMin: Math.min(a[id].activeMin, b[id].activeMin),
    starts: [Math.min(a[id].starts[0], b[id].starts[0]), Math.max(a[id].starts[1], b[id].starts[1])],
    completions: [Math.min(a[id].completions[0], b[id].completions[0]), Math.max(a[id].completions[1], b[id].completions[1])],
    successes: [Math.min(a[id].successes[0], b[id].successes[0]), Math.max(a[id].successes[1], b[id].successes[1])],
  };
  return out;
}
function widen(prev, next) {
  // Loop widening: after repeated growth, hi -> Infinity. lo is a minimum
  // over paths (a loop may be skipped), so lo never widens upward.
  const out = Object.create(null);
  for (const id of Object.keys(next)) {
    out[id] = {
      closed: next[id].closed,
      activeMax: next[id].activeMax > prev[id].activeMax ? INF : next[id].activeMax,
      activeMin: next[id].activeMin,
      starts: [next[id].starts[0], next[id].starts[1] > prev[id].starts[1] ? INF : next[id].starts[1]],
      completions: [next[id].completions[0], next[id].completions[1] > prev[id].completions[1] ? INF : next[id].completions[1]],
      successes: [next[id].successes[0], next[id].successes[1] > prev[id].successes[1] ? INF : next[id].successes[1]],
    };
  }
  return out;
}
// A collection event is the normal edge of one serial, eager stage.
// The trusted frontend supplies a fixed input length. Exceptional edges
// must instead expose the completed prefix and failing attempt explicitly.
export function collectionBounds(operation, length) {
  if (!Number.isSafeInteger(length) || length < 0) throw new RangeError('invalid collection length');
  switch (operation) {
    case 'map': case 'filter': return [length, length];
    case 'find': return [length === 0 ? 0 : 1, length];
    default: throw new TypeError('unknown collection operation');
  }
}

function transfer(state, block) {
  const out = structuredClone(state);
  for (const call of block.calls ?? []) {
    if (call.effect === 'publish' || call.target === 'unknown') continue; // handled as unknown below
    const c = out[call.instance];
    if (!Object.hasOwn(out, call.instance)) throw new Error('unknown callable');
    if (call.effect === 'collection') {
      const [lo, hi] = collectionBounds(call.operation, call.length);
      for (const range of [c.starts, c.completions, c.successes]) {
        range[0] += lo;
        range[1] += hi;
      }
      continue;
    }
    c.activeMax = Math.max(0, c.activeMax + (call.effect === 'start' ? 1 : -1));
    c.activeMin = Math.max(0, c.activeMin + (call.effect === 'start' ? 1 : -1));
    if (call.effect === 'start') { c.starts[0] += 1; c.starts[1] += 1; }
    else if (call.effect === 'complete') { c.completions[0] += 1; c.completions[1] += 1; }
    else if (call.effect === 'success') { c.completions[0]++; c.completions[1]++; c.successes[0] += 1; c.successes[1] += 1; }
    else throw new Error(`unknown call effect ${call.effect}`);
  }
  // A block's retire terminator follows its instructions. A different
  // ordering is represented by splitting the block at the fence.
  if (block.retire !== undefined) out[block.retire].closed = true;
  return out;
}

// Normalize immutable references only. Ambiguous targets require a dynamic check.
function resolveGraph(program, contracts) {
  const { aliases = {}, blocks, entry } = program;
  const name = x => typeof x === 'string' && x.length > 0;
  const resolved = new Map(Object.keys(contracts).map(id => [id, id]));
  for (const alias of Object.keys(aliases)) {
    if (!name(alias) || Object.hasOwn(contracts, alias)) throw new Error('ambiguous alias');
    let id = alias;
    const path = new Set();
    while (!resolved.has(id)) {
      if (!name(id) || !Object.hasOwn(aliases, id) || path.has(id)) throw new Error('unresolved or cyclic alias');
      path.add(id);
      id = aliases[id];
    }
    for (const ref of path) resolved.set(ref, id);
  }
  if (!name(entry) || !Object.hasOwn(blocks, entry)) throw new Error('missing entry');
  const normalized = Object.create(null);
  for (const [id, block] of Object.entries(blocks)) {
    const { calls = [], succ = [], exit } = block;
    if (!name(id) || !Array.isArray(calls) || !Array.isArray(succ) ||
        !succ.every(x => name(x) && Object.hasOwn(blocks, x)) ||
        (succ.length ? exit !== undefined : !EXIT_KINDS.includes(exit)))
      throw new Error('invalid successors or exit at ' + id);
    if (block.retire !== undefined && !resolved.has(block.retire)) throw new Error('unknown retirement target');
    normalized[id] = { ...block, retire: resolved.get(block.retire), calls: calls.map(c => {
      if (c.effect === 'publish') return c;
      if (!resolved.has(c.instance)) throw new Error('unknown callable');
      return { ...c, instance: resolved.get(c.instance) };
    }) };
  }
  return { ...program, blocks: normalized };
}

// Shortest path to the offending instruction that avoids this publication.
function bypass(program, dest, event) {
  const queue = [program.entry], prev = new Map([[program.entry, null]]);
  for (const id of queue) {
    if (id === dest) {
      const path = [];
      for (let cur = id; cur !== null; cur = prev.get(cur)) path.push(cur);
      return path.reverse();
    }
    const b = program.blocks[id];
    if (b.calls.some(c => c.effect === 'publish' && c.event === event)) continue;
    for (const next of b.succ ?? []) if (!prev.has(next)) {
      prev.set(next, id);
      queue.push(next);
    }
  }
  throw new Error('missing witness for order diagnostic');
}

export function analyzeProgram(program, contracts) {
  program = resolveGraph(program, contracts);
  const instances = Object.keys(contracts);
  const intervals = Object.create(null);
  for (const id of instances) intervals[id] = parseInterval(contracts[id]);
  const states = { __proto__: null, [program.entry]: zeroState(instances) };
  const visits = Object.create(null);
  // Must analysis over trusted, activation-local normal-edge publications.
  const after = program.after ?? {};
  const valid = x => typeof x === 'string' && x.length > 0;
  for (const [cb, events] of Object.entries(after)) {
    if (!Object.hasOwn(contracts, cb) || !Array.isArray(events) || !events.every(valid))
      throw new TypeError('invalid order requirement');
  }
  const facts = new Map([[program.entry, new Set()]]);
  const worklist = [program.entry];
  const unknownTargets = new Set();
  for (const b of Object.values(program.blocks)) for (const c of b.calls ?? []) if (c.target === 'unknown') {
    if (!Object.hasOwn(contracts, c.instance)) throw new Error('unresolved indirect instance');
    unknownTargets.add(c.instance);
  }
  while (worklist.length) {
    const id = worklist.shift();
    const block = program.blocks[id];
    if (!block) throw new Error(`missing block ${id}`);
    visits[id] = (visits[id] ?? 0) + 1;
    const out = transfer(states[id], block);
    const published = new Set(facts.get(id));
    for (const c of block.calls ?? []) {
      if (c.effect === 'publish') {
        if (!valid(c.event) || c.target === 'unknown') throw new Error('invalid publication');
        published.add(c.event);
      }
    }
    for (const succ of block.succ ?? []) {
      const old = facts.get(succ);
      const meet = old ? new Set([...old].filter(e => published.has(e))) : published;
      facts.set(succ, meet);
      const merged = states[succ] ? (visits[succ] >= 3 ? widen(states[succ], hull(states[succ], out)) : hull(states[succ], out)) : out;
      if (old?.size !== meet.size || JSON.stringify(merged) !== JSON.stringify(states[succ])) { states[succ] = merged; worklist.push(succ); }
    }
  }
  const results = Object.create(null);
  const violations = [];
  for (const id of instances) {
    const iv = intervals[id];
    const perBlock = Object.create(null);
    for (const [bid, st] of Object.entries(states)) {
      const block = program.blocks[bid];
      const seen = new Set(facts.get(bid));
      let active = st[id].activeMin;
      let hi = st[id].starts[1];
      for (const [index, c] of (block.calls ?? []).entries()) {
        if (c.effect === 'publish') { seen.add(c.event); continue; }
        if (c.instance !== id) continue;
        const stage = c.effect === 'collection';
        if (stage && c.length === 0) continue;
        if (st[id].closed && (stage || c.effect === 'start' || c.target === 'unknown'))
          violations.push({ code: 'admission-closed', instance: id, block: bid, index });
        if (c.target === 'unknown') {
          if (!isExactlyOnce(iv) && (iv.max !== INF || iv.min || after[id]?.length))
            violations.push({ code: 'unproved-indirect-call', instance: id, block: bid, index });
          continue;
        }
        if (!stage && c.effect !== 'start') {
          if (!active) violations.push({ code: 'completion-without-start', instance: id, block: bid, index });
          else active--;
          continue;
        }
        if (!stage) active++;
        hi += stage ? c.length : 1;
        if (hi > iv.max) violations.push({ code: 'permission-exceeded', instance: id, block: bid, index, startsHi: hi, max: iv.max });
        for (const event of Object.hasOwn(after, id) ? after[id] : []) {
          if (!seen.has(event)) violations.push({ code: 'missing-prerequisite', instance: id, block: bid, index, event, path: bypass(program, bid, event) });
        }
      }
      if (block.exit) {
        const end = transfer(st, block)[id];
        perBlock[bid] = end;
        if (block.exit === 'success' && end.successes[0] < iv.min)
          violations.push({ code: 'obligation-unmet-on-success', instance: id, block: bid, successesLo: end.successes[0], min: iv.min });
      }
    }
    results[id] = { interval: iv, unknownTarget: unknownTargets.has(id), exits: perBlock };
    if (unknownTargets.has(id) && isExactlyOnce(iv)) {
      violations.push({ code: 'unknown-target-cannot-prove-exactly-once', instance: id });
    }
  }
  return { intervals, results, violations, states };
}

// ---------------------------------------------------------------------------
// Capture / escape analysis. Capture modes are the ch.04 canonical forms.
// ---------------------------------------------------------------------------
export function checkCaptures(captures) {
  const violations = [];
  const taken = new Set();
  for (const c of captures) {
    if (!CAPTURE_MODES.includes(c.mode)) violations.push({ code: 'unknown-capture-mode', capture: c.name, mode: c.mode });
    if (c.mode === 'take!' && taken.has(c.name)) violations.push({ code: 'double-take', capture: c.name });
    if (c.mode === 'take!') taken.add(c.name);
    if (c.mode === 'borrow!' && c.exclusive && c.overlapsExclusive) violations.push({ code: 'overlapping-exclusive-loans', capture: c.name });
    if (c.mode === 'share!' && c.exclusive) violations.push({ code: 'share-with-exclusive-loan', capture: c.name });
  }
  return violations;
}

export function checkEscape({ captures, sinks }) {
  const byName = new Map();
  const violations = [];
  for (const c of captures) {
    if (typeof c.name !== 'string' || !c.name || byName.has(c.name))
      violations.push({ code: 'ambiguous-capture', capture: c.name });
    else byName.set(c.name, c);
  }
  for (const sink of sinks) {
    const c = byName.get(sink.capture);
    if (!c) { violations.push({ code: 'unknown-capture', capture: sink.capture }); continue; }
    // Omitted scope on both sides denotes the current lexical activation.
    if (c.mode === 'borrow!' && (sink.sink !== 'local' || c.scope !== sink.scope)) {
      violations.push({ code: 'borrow-escapes-scope', capture: c.name, sink: sink.sink });
    }
    if (c.mode === 'copy!' && sink.sink === 'foreign' && !c.foreignRetentionBound) {
      violations.push({ code: 'foreign-retention-unbounded', capture: c.name });
    }
    if (c.mode === 'take!' && sink.sink === 'local' && sink.scope !== c.scope) {
      violations.push({ code: 'take-across-scope-without-transfer', capture: c.name });
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------
// Retirement state machine with admission fencing and invocation leases.
// ---------------------------------------------------------------------------
// Give the publishing authority only to the producer. Pass the opaque
// observer to the consumer. Allocate a new pair per dynamic activation.
const observers = new WeakMap();
export function milestone() {
  let ready = false;
  const observer = Object.freeze({});
  observers.set(observer, () => ready);
  return { observer, publish() { ready = true; } };
}

export class CallableInstance {
  #leases = new Set();
  #requires;
  get active() { return this.#leases.size; }
  constructor({ id, interval, concurrency = 'serial', reentrant = false, requires = [] }) {
    if (!Array.isArray(requires)) throw new TypeError('invalid prerequisites');
    this.#requires = Array.from(requires, token => {
      if (!observers.has(token)) throw new TypeError('invalid milestone');
      return observers.get(token);
    });
    this.id = id;
    if (!['serial', 'concurrent'].includes(concurrency)) throw new TypeError('unknown concurrency');
    this.interval = Object.freeze(parseInterval(interval));
    this.concurrency = concurrency;
    // An unqualified admission cannot prove it is on the same call stack.
    // Reentry does not authorize unrelated overlapping serial invocations.
    this.reentrant = reentrant;
    this.state = 'created'; // created -> registered -> active -> closing -> retired -> reclaimed
    this.admissionOpen = true;

    this.starts = 0;
    this.completions = 0;
    this.successes = 0;
    this.drops = 0;
    this.lateCallbacks = 0;
    this.cancelledBeforeStart = false;
    this.retireRequested = false;
  }
  register() { if (this.state === 'created') this.state = 'registered'; return this.state; }
  admit() {
    // Atomic admission decision: no third outcome between fence and grant.
    if (!this.admissionOpen || this.state === 'closing' || this.state === 'retired' || this.state === 'reclaimed') return { admitted: false, reason: 'admission-closed' };
    if (this.starts + 1 > this.interval.max) return { admitted: false, reason: 'permission-exceeded' };
    if (this.concurrency === 'serial' && this.active > 0) return { admitted: false, reason: 'serial-active' };
    if (!this.#requires.every(ready => ready())) return { admitted: false, reason: 'missing-prerequisite' };
    const lease = Symbol();
    this.#leases.add(lease);
    this.starts += 1; this.state = 'active';
    return { admitted: true, lease };
  }
  complete(lease, outcome) {
    if (!EXIT_KINDS.includes(outcome)) return { ok: false, reason: 'invalid-outcome' };
    if (!this.#leases.delete(lease)) return { ok: false, reason: 'invalid-lease' };
    this.completions += 1;
    if (outcome === 'success') this.successes += 1;
    if (this.state === 'closing' && this.active === 0) this.#maybeDrop();
    return { ok: true };
  }
  cancel() {
    if (this.starts === 0) this.cancelledBeforeStart = true;
    // Cancellation of an in-flight invocation does not retire the instance.
    return { cancelled: true, retired: false };
  }
  retire({ fromInvocationOf = null } = {}) {
    if (fromInvocationOf === this.id) return { ok: false, reason: 'self-retirement-deadlock' };
    if (this.retireRequested) return { ok: true, noop: true }; // idempotent request; drop still exactly once
    this.retireRequested = true;
    this.admissionOpen = false; // close admission BEFORE draining / dropping
    this.state = 'closing';
    if (this.active === 0) this.#maybeDrop();
    return { ok: true, state: this.state };
  }
  #maybeDrop() {
    if (this.drops === 0 && this.state === 'closing' && this.active === 0) {
      this.drops = 1; this.state = 'retired';
      // Reclamation follows retirement; captures are dropped exactly once,
      // including the zero-call path (active === 0 from the start).
      this.state = 'reclaimed';
    }
  }
  lateCallback() {
    if (!this.admissionOpen) { this.lateCallbacks += 1; return { dispatched: false, counted: true }; }
    const grant = this.admit();
    return { ...grant, dispatched: grant.admitted };
  }
  checkObligationOnSuccess() {
    return checkCounts(this.interval, { starts: this.starts, completions: this.completions, successfulCompletions: this.successes, exitKind: 'success' });
  }
}

/** Bounded interleaving exploration of admission/retire/lease steps. */
export function exploreInterleavings({ maxStarts = 3, mode = 'multithreaded' } = {}) {
  if (!SCHEDULING_MODES.includes(mode)) throw new RangeError(`unknown scheduling mode ${mode}`);
  // This exploration uses synchronous non-suspending bodies only.
  // Abstract state: [admissionOpen, active, starts, dropped, retired]
  const start = [true, 0, 0, 0, false];
  const seen = new Set([JSON.stringify(start)]);
  const queue = [start];
  let transitions = 0;
  const steps = (s) => {
    const [open, active, starts, dropped, retired] = s;
    const out = [];
    if (open && !retired && starts < maxStarts && (mode === 'multithreaded' || active === 0)) out.push([true, active + 1, starts + 1, dropped, retired]); // admit+start
    if (active > 0) out.push([open, active - 1, starts, dropped, retired]); // complete
    if (!retired) out.push([false, active, starts, dropped, true]); // retire: fence first
    if (retired && active === 0 && dropped === 0) out.push([false, active, starts, 1, true]); // drop once
    return out;
  };
  while (queue.length) {
    const s = queue.shift();
    const [open, active, starts, dropped, retired] = s;
    if (dropped > 1) throw new Error('invariant: double drop');
    if (dropped === 1 && !retired) throw new Error('invariant: drop before retirement');
    if (dropped === 1 && active > 0) throw new Error('invariant: drop with active lease');
    for (const t of steps(s)) {
      if (!open && (t[0] || t[2] !== starts)) throw new Error('admission after retirement');
      transitions += 1;
      const k = JSON.stringify(t);
      if (!seen.has(k)) { seen.add(k); queue.push(t); }
    }
  }
  return { mode, states: seen.size, transitions };
}

// ---------------------------------------------------------------------------
// Typed FFI callback contracts.
// ---------------------------------------------------------------------------
export function validateFfiContract(c) {
  const required = ['retention', 'ownership', 'cardinality', 'affinity', 'retirementAck'];
  const violations = required.filter((k) => c[k] === undefined || c[k] === null || c[k] === '')
    .map((k) => ({ code: 'ffi-contract-missing-field', field: k }));
  if (c.cardinality !== undefined) { try { parseInterval(c.cardinality); } catch { violations.push({ code: 'ffi-cardinality-invalid', cardinality: c.cardinality }); } }
  if (c.ownership === 'borrow!' && c.retention === 'unbounded') violations.push({ code: 'ffi-borrow-unbounded-retention' });
  return violations;
}

// ---------------------------------------------------------------------------
// Optimization preservation: observable projection must be preserved.
// ---------------------------------------------------------------------------
// Conservative structural equivalence. CFG rewrites need an independent proof.
// Sort block keys only. Within a block, order, target and event identity matter.
export function observableProjection(program) {
  const sorted = o => Object.entries(o ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return [program.entry, sorted(program.aliases), sorted(program.after), sorted(program.producers),
    sorted(program.blocks).map(([id, b]) => [
      id, b.succ ?? [], b.exit, b.retire,
      (b.calls ?? []).map(c => sorted(c)),
    ])];
}

export function checkPreservation(before, after, transform) {
  const violations = [];
  if (transform === 'dce') {
    for (const [id, b] of Object.entries(before.blocks)) {
      const a = after.blocks[id];
      if (b.retire && b.retire !== a?.retire) violations.push({ code: 'dce-removed-retirement', block: id });
      if (b.exit && b.exit !== a?.exit) violations.push({ code: 'dce-removed-exit', block: id });
    }
  }
  if (!violations.length && JSON.stringify(observableProjection(before)) !== JSON.stringify(observableProjection(after)))
    violations.push({ code: 'callback-preservation-unproved', transform });
  return violations;
}

// Storage optimization is independent of order and lifetime enforcement.
// A count proof alone cannot remove an ordering guard or active-lease tracking.
export function loweringPlan({ interval, noescape, concurrency, captures = [], suspends,
                               staticallyProved = false, requires = [], orderProved = false }) {
  const iv = parseInterval(interval);
  if (!Array.isArray(requires) || !['serial','concurrent'].includes(concurrency))
    throw new TypeError('invalid lowering contract');
  const local = noescape === true && concurrency === 'serial' && suspends === false;
  if (iv.max === 0 && local && staticallyProved === true)
    return { strategy: 'closure-elimination', runtimeChecks: [], preserveCaptureEffects: true };
  const runtimeChecks = [];
  if (staticallyProved !== true) runtimeChecks.push('admission-guard');
  if (requires.length && orderProved !== true) runtimeChecks.push('prerequisite-guard');
  if (!local) runtimeChecks.push('retirement-fence', 'lease-count');
  return {
    strategy: !local ? 'heap-closure' : captures.length ? 'stack-allocation' : 'scalar-replacement',
    runtimeChecks,
    runtimeSync: local ? 'none' : 'lease-counter',
    preserveCaptureEffects: true,
  };
}

// Normalized input from a trusted frontend. Derive publication from a
// successful completion rather than accepting a marker on an arbitrary edge.
// Each event denotes the first success in this activation, never a later epoch.
export function checkedLowering(program, contracts, layouts) {
  const graph = resolveGraph(program, contracts);
  const producers = new Map(Object.entries(program.producers ?? {}));
  for (const [event, id] of producers)
    if (!event || typeof id !== 'string' || !Object.hasOwn(contracts, id))
      throw new TypeError('unknown producer');
  for (const requirements of Object.values(graph.after ?? {}))
    for (const event of requirements)
      if (!producers.has(event)) throw new TypeError('undeclared prerequisite');
  const origin = new Map();
  for (const [bid, block] of Object.entries(graph.blocks)) {
    const indices = [];
    origin.set(bid, indices);
    block.calls = block.calls.flatMap((c, index) => {
      if (Object.hasOwn(c, 'count')) throw new TypeError('use a checked collection effect');
      const stage = c.effect === 'collection';
      if (stage) collectionBounds(c.operation, c.length);
      if (c.effect === 'publish') throw new TypeError('manual publication');
      if (c.target === 'unknown') throw new TypeError('unresolved producer or consumer');
      const events = [c];
      if (c.effect === 'success' || (stage && c.length > 0)) {
        for (const [event, id] of producers)
          if (id === c.instance) events.push({ effect: 'publish', event });
      }
      for (const _ of events) indices.push(index);
      return events;
    });
  }
  const { violations, states } = analyzeProgram(graph, contracts);
  for (const id of Object.keys(contracts)) {
    const { captures = [], sinks = [], noescape, suspends } = layouts[id];
    for (const v of [...checkCaptures(captures), ...checkEscape({captures, sinks})])
      violations.push({ ...v, instance: id });
    for (const c of captures) {
      if (c.mode !== 'borrow!') continue;
      if (c.exclusive && layouts[id].concurrency === 'concurrent' && parseInterval(contracts[id]).max > 1)
        violations.push({code:'concurrent-exclusive-borrow', capture:c.name, instance:id});
      if (noescape !== true) violations.push({code:'borrow-escapes-scope', capture:c.name, instance:id});
      if (suspends !== false && c.pinned !== true)
        violations.push({code:'borrow-across-suspension', capture:c.name, instance:id});
    }
  }
  for (const [bid, state] of Object.entries(states)) {
    const block = graph.blocks[bid];
    for (const id of Object.keys(contracts)) {
      const layout = layouts[id];
      let live = state[id].activeMax;
      for (const [index, c] of block.calls.entries()) {
        if (c.instance !== id) continue;
        if (c.effect === 'collection' && c.length === 0) continue;
        if (c.effect === 'start' || c.effect === 'collection') {
          if (live && layout.concurrency === 'serial')
            violations.push({code:'serial-overlap', instance:id, block:bid, index});
          if (c.effect === 'start') live++;
        } else live = Math.max(0, live - 1);
      }
      if (block.exit && layout.noescape === true && live)
        violations.push({code:'live-at-scope-exit', instance:id, block:bid});
    }
  }
  // Compiler-injected publications have no separate source position.
  for (const v of violations) {
    if (!origin.has(v.block)) continue;
    const block = program.blocks[v.block];
    if (v.index !== undefined) {
      v.index = origin.get(v.block)[v.index];
      const source = block.calls[v.index];
      if (source.instance !== v.instance) v.reference = source.instance;
      if (source.span !== undefined) v.span = source.span;
    } else if (block.exitSpan !== undefined) v.span = block.exitSpan;
  }
  if (violations.length) return { violations, plans: null };
  const plans = Object.create(null);
  for (const [id, interval] of Object.entries(contracts)) {
    const layout = layouts[id];
    const local = layout.noescape === true && layout.concurrency === 'serial' && layout.suspends === false;
    plans[id] = loweringPlan({ ...layout, interval, requires: Object.hasOwn(graph.after ?? {}, id) ? graph.after[id] : [],
      staticallyProved: local, orderProved: local });
  }
  return { violations, plans };
}
