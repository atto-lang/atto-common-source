// Reference lowering for a closed, data-only, signed i64 profile. No guest callbacks.
const MAX_VERSION = (1n << 64n) - 1n;
const WORK = 65536;
const fail = (code, where = '') => { throw Object.assign(new Error(code + ' ' + where), {code}); };
function tuple(value, n) {
  if (!Array.isArray(value) || value.length !== n) fail('shape');
  return value;
}
function list(value, max, min = 1) {
  if (!Array.isArray(value) || value.length > max || value.length < min) fail('limit');
  return value;
}
function name(s) {
  if (typeof s !== 'string' || !/^[a-z][a-z0-9_]{0,127}$/.test(s)) fail('identifier');
  return s;
}
function checked(n, where) {
  if (BigInt.asIntN(64, n) !== n) fail('overflow', where);
  return n;
}
function literal(s) {
  if (typeof s !== 'string' || s.length > 20 || !/^(?:0|-?[1-9][0-9]*)$/.test(s)) fail('i64');
  return checked(BigInt(s), 'literal');
}
function decode(text) {
  if (typeof text !== 'string' || text.length > 131072) fail('encoding');
  return JSON.parse(text);
}

// Check stack types and transitive work/depth for each function before running
// any node. Every instruction consumes only owned i64 values. There is no
// ambient environment, branch, dynamic target, recursion or external effect.
function functions(rows) {
  const byName = new Map();
  for (const row of list(rows, 128, 0)) {
    const [id, arity, code] = tuple(row, 3);
    if (byName.has(name(id))) fail('duplicate', id);
    if (!Number.isInteger(arity) || arity < 1 || arity > 32) fail('arity', id);
    byName.set(id, {arity, code: list(code, 256)});
  }
  function check(id, path) {
    const fn = byName.get(name(id));
    const trace = [...path, id];
    if (!fn) fail('unknown-call', trace.join(' -> '));
    if (fn.cost) return fn;
    if (path.includes(id)) fail('recursion', trace.join(' -> '));
    let depth = 1, cost = 0, stack = 0;
    const ops = [];
    for (const inst of fn.code) {
      if (!Array.isArray(inst) || inst.length < 1 || inst.length > 2) fail('shape');
      const [op, arg] = inst;
      cost++;
      if (op === 'arg') {
        tuple(inst, 2);
        if (!Number.isInteger(arg) || arg < 0 || arg >= fn.arity) fail('argument', id);
        ops.push([op, arg]);
      } else if (op === 'lit') {
        tuple(inst, 2);
        ops.push([op, literal(arg)]);
      } else if (op === 'call') {
        tuple(inst, 2);
        const target = check(arg, trace);
        cost += target.cost;
        depth = Math.max(depth, 1 + target.depth);
        stack -= target.arity;
        ops.push([op, target]);
      } else if (op === 'add' || op === 'sub' || op === 'mul') {
        tuple(inst, 1);
        stack -= 2;
        ops.push([op]);
      } else fail('unapproved-operation', trace.join(' -> '));
      if (stack < 0) fail('stack', id);
      if (++stack > 64 || depth > 32 || cost > WORK) fail('work', id);
    }
    if (stack !== 1) fail('stack', id);
    return Object.assign(fn, {ops, cost, depth});
  }
  for (const id of byName.keys()) check(id, []);
  return byName;
}

function invoke(fn, args, node) {
  const stack = [];
  for (const [op, operand] of fn.ops) {
    switch (op) {
      case 'arg': stack.push(args[operand]); break;
      case 'lit': stack.push(operand); break;
      case 'call': stack.push(invoke(operand, stack.splice(-operand.arity), node)); break;
      default: {
        const right = stack.pop(), left = stack.pop();
        stack.push(checked(op === 'add' ? left + right :
                           op === 'sub' ? left - right : left * right, node));
      }
    }
  }
  return stack[0];
}

function orderOf(nodes) {
  const ready = [], users = new Map(), degree = new Map();
  for (const id of nodes.keys()) users.set(id, []);
  for (const [id, node] of nodes) {
    const deps = new Set();
    for (const edge of node.args) {
      if (!nodes.has(edge.id)) fail('dependency', edge.id);
      if (edge.seed === undefined && nodes.get(edge.id).fn) deps.add(edge.id);
    }
    for (const dep of deps) users.get(dep).push(id);
    if (node.fn) {
      degree.set(id, deps.size);
      if (!deps.size) ready.push(id);
    }
  }
  const order = [];
  while (ready.length) {
    const id = ready.sort().shift();
    order.push(id);
    for (const user of users.get(id)) {
      degree.set(user, degree.get(user) - 1);
      if (!degree.get(user)) ready.push(user);
    }
  }
  if (order.length !== degree.size) {
    // Walk remaining predecessor edges until a node repeats.
    const path = [];
    let id = [...degree.keys()].find(key => degree.get(key));
    while (!path.includes(id)) {
      path.push(id);
      id = nodes.get(id).args.find(e => e.seed === undefined && degree.get(e.id)).id;
    }
    fail('cycle', [...path.slice(path.indexOf(id)), id].join(' <- '));
  }
  return order;
}

export function lowerReactor(text) {
  const [tag, routines, rows, outputs] = tuple(decode(text), 4);
  if (tag !== 'reactor-i64-v1') fail('profile');
  const table = functions(routines);
  const nodes = new Map(), initial = new Map();
  let slots = 0, work = 0;
  for (const row of list(rows, 256)) {
    const [op, id, target, inputs] = list(row, 4, 3);
    if (nodes.has(name(id))) fail('duplicate', id);
    if (op === 'source') {
      tuple(row, 3);
      initial.set(id, literal(target));
      nodes.set(id, {args: []});
      continue;
    }
    tuple(row, 4);
    if (op !== 'map' && op !== 'combine') fail('operation', id);
    const fn = table.get(name(target));
    if (!fn) fail('unknown-call', id);
    if (list(inputs, 32).length !== fn.arity || (op === 'map') !== (fn.arity === 1))
      fail('arity', id);
    slots += inputs.length;
    work += fn.cost;
    if (slots > 1024 || work > WORK) fail('work', id);
    const args = inputs.map(edge => {
      if (typeof edge === 'string') return {id: name(edge)};
      const [kind, ref, seed] = tuple(edge, 3);
      if (kind !== 'delay') fail('edge', id);
      return {id: name(ref), seed: literal(seed)};
    });
    nodes.set(id, {fn, args});
  }
  if (!initial.size) fail('no-source');
  const schedule = Object.freeze(orderOf(nodes));
  if (new Set(list(outputs, nodes.size)).size !== outputs.length) fail('duplicate-output');
  for (const key of outputs) if (!nodes.has(name(key))) fail('output', key);

  function evaluate(old, staged) {
    const versions = Object.create(null);
    function set(key, value) {
      const version = old ? old.versions[key] + BigInt(old.values[key] !== value) : 0n;
      if (version > MAX_VERSION) fail('version', key);
      versions[key] = version;
      staged[key] = value;
    }
    for (const key of initial.keys()) set(key, staged[key]);
    for (const id of schedule) {
      const {fn, args} = nodes.get(id);
      const values = args.map(e => e.seed === undefined ? staged[e.id] :
        old ? old.values[e.id] : e.seed);
      set(id, invoke(fn, values, id));
    }
    return Object.freeze({
      epoch: old ? old.epoch + 1n : 0n, versions: Object.freeze(versions),
      values: Object.freeze(staged),
      batch: old ? Object.freeze(outputs.map(key => staged[key])) : null
    });
  }

  function instantiate() {
    let current = evaluate(null, Object.assign(Object.create(null), Object.fromEntries(initial)));
    function update(assignments) {
      if (current.epoch === MAX_VERSION) fail('epoch');
      const staged = Object.create(null), seen = new Set();
      for (const id of initial.keys()) staged[id] = current.values[id];
      for (const pair of list(decode(assignments), initial.size)) {
        const [id, value] = tuple(pair, 2);
        if (!initial.has(name(id)) || seen.has(id)) fail('assignment', id);
        seen.add(id);
        staged[id] = literal(value);
      }
      current = evaluate(current, staged);
      return current;
    }
    return Object.freeze({read: () => current, update});
  }
  return Object.freeze({schedule, work, slots, instantiate});
}
