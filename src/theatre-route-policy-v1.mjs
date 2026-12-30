// Backend-neutral HOST_ONLY route selection reference. Input snapshots must be
// supplied by trusted runtime adapters. A selected endpoint is a hint, never
// an admission grant. No I/O, authority issuance or actor activation occurs here.
const MAX_ENDPOINTS = 4096;
const MAX_HOPS = 16;
const validId = x => typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const uint = x => Number.isSafeInteger(x) && x >= 0;
const compareId = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function select_route(snapshot, request, policy) {
  if (!Array.isArray(snapshot) || snapshot.length > MAX_ENDPOINTS ||
      !request || !validId(request.service) || !uint(request.generation) ||
      !uint(request.bytes) || !uint(request.now) || !uint(request.deadline) ||
      !validId(request.protocol) || !validId(request.tenant) ||
      !policy || !['round_robin','least_loaded','power_of_two','local_first'].includes(policy.kind))
    throw new TypeError('invalid routing input');
  if (request.keyed_endpoint !== undefined && !validId(request.keyed_endpoint))
    throw new TypeError('invalid keyed endpoint');
  if ((policy.kind === 'round_robin' || policy.kind === 'power_of_two') && !uint(policy.index))
    throw new TypeError('invalid selection index');
  if (policy.kind === 'local_first' && !validId(policy.local_node))
    throw new TypeError('invalid local node');
  const ids = new Set();
  for (const e of snapshot) {
    if (!e || !validId(e.id) || ids.has(e.id) || !validId(e.node) ||
        !validId(e.service) || !validId(e.tenant) || !validId(e.protocol) ||
        !uint(e.generation) || !uint(e.expires_at) || !uint(e.slots) ||
        !uint(e.free_bytes) || !uint(e.outstanding) || !uint(e.weight) || e.weight === 0 ||
        typeof e.authorized !== 'boolean' || typeof e.ready !== 'boolean' ||
        typeof e.draining !== 'boolean') throw new TypeError('invalid endpoint snapshot');
    ids.add(e.id);
  }
  if (request.now >= request.deadline) return {kind:'deadline'};
  const eligible = snapshot.filter(e => e.authorized && e.ready && !e.draining &&
    e.service === request.service && e.tenant === request.tenant &&
    e.protocol === request.protocol && e.generation === request.generation &&
    e.expires_at > request.now && e.slots > 0 && e.free_bytes >= request.bytes &&
    (request.keyed_endpoint === undefined || e.id === request.keyed_endpoint)).sort(compareId);
  if (!eligible.length) return {kind:'unavailable'};
  // Exact rational comparison avoids floating-point rounding and overflow.
  const load = (a,b) => {
    const lhs = BigInt(a.outstanding)*BigInt(b.weight);
    const rhs = BigInt(b.outstanding)*BigInt(a.weight);
    return lhs < rhs ? -1 : lhs > rhs ? 1 : compareId(a,b);
  };
  let chosen;
  if (policy.kind === 'round_robin') chosen = eligible[policy.index % eligible.length];
  else if (policy.kind === 'power_of_two') {
    // Independent sample entropy is supplied by caller; index decomposes into
    // one first choice and one offset among remaining endpoints.
    const i = policy.index % eligible.length;
    const j = eligible.length === 1 ? i : (i + 1 + Math.floor(policy.index / eligible.length) % (eligible.length-1)) % eligible.length;
    chosen = load(eligible[i],eligible[j]) <= 0 ? eligible[i] : eligible[j];
  } else {
    let pool = eligible;
    if (policy.kind === 'local_first') {
      const local = eligible.filter(e=>e.node===policy.local_node);
      if (local.length) pool = local;
    }
    chosen = pool.reduce((a,b)=>load(a,b)<=0?a:b);
  }
  return {kind:'hint',endpoint:chosen.id,generation:chosen.generation};
}

export function forward_route(state,next,now) {
  if (!state || !uint(state.hops) || state.hops > MAX_HOPS || !uint(state.deadline) ||
      !Array.isArray(state.visited) || state.visited.length < 1 ||
      state.visited.length + state.hops > MAX_HOPS+1 ||
      Array.from(state.visited).some(id=>!validId(id)) || new Set(state.visited).size !== state.visited.length ||
      !validId(next) || !uint(now)) throw new TypeError('invalid forwarding state');
  if (now >= state.deadline) return {kind:'deadline'};
  if (!state.hops) return {kind:'exhausted'};
  if (state.visited.includes(next)) return {kind:'cycle'};
  return {kind:'forward',state:{hops:state.hops-1,deadline:state.deadline,visited:[...state.visited,next]}};
}

// HOST_ONLY, one serialized receiver per tenant/service endpoint. Keep this
// ledger alive across handoffs until all old work has physically retired.
// The adapter supplies fresh, plain data for current (including authenticated
// principal, graph/capability decisions and receiver-clock deadline). Never
// deserialize current from a DATA frame. Epochs come from trusted placement.
export function create_receiver({endpoint, tenant, service, slots, bytes}) {
  if (![endpoint, tenant, service].every(validId) || !uint(slots) || !slots ||
      !uint(bytes) || !bytes) throw new TypeError('invalid receiver limits');
  const held = new Map();
  let used = 0;

  // Use the underlying view length even if an own property shadows length.
  const byteLength = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;

  function check(hint, request, current, size) {
    if (hint?.kind !== 'hint' || !request || !current || !uint(size) ||
        ![request.actor, request.correlation, request.principal, request.protocol].every(validId) ||
        ![request.generation, request.epoch, request.bytes, current.now,
          current.deadline, current.expires_at].every(uint) ||
        request.bytes !== size) return {kind:'invalid'};
    if (request.tenant !== tenant || request.service !== service ||
        current.tenant !== tenant || current.service !== service ||
        current.principal !== request.principal || current.protocol !== request.protocol ||
        current.authorized !== true || current.graph_allowed !== true ||
        current.capable !== true || current.compatible !== true) return {kind:'denied'};
    if (current.now >= current.deadline) return {kind:'deadline'};
    if (hint.endpoint !== endpoint || current.owner !== endpoint || current.actor !== request.actor ||
        hint.generation !== request.generation || current.generation !== request.generation ||
        current.epoch !== request.epoch || current.now >= current.expires_at)
      return {kind:'fenced'};
    if (current.ready !== true || current.draining !== false) return {kind:'unavailable'};

    return {kind:'current'};
  }

  function admit(hint, request, current, payload) {
    if (!Buffer.isBuffer(payload)) return {kind:'invalid'};
    let size;
    try { size = byteLength.call(payload); } catch { return {kind:'invalid'}; }
    const result = check(hint, request, current, size);
    if (result.kind !== 'current') return result;
    // No suspension between checking both bounds and taking both charges.
    // A lease stays local. Cancellation alone never returns capacity.

    if (held.size >= slots || size > bytes - used) return {kind:'overloaded'};
    const lease = Symbol();
    held.set(lease, {size, hint:{kind:'hint', endpoint, generation:request.generation},
      request:{tenant, service, actor:request.actor, principal:request.principal,
        protocol:request.protocol, generation:request.generation, epoch:request.epoch,
        correlation:request.correlation, bytes:size}});
    used += size;
    return {kind:'admitted', lease};
  }

  // Advisory preflight only. Storage must compare authority atomically
  // with publication. A rejected preflight does not retire in-flight work.
  function recheck(lease, current) {
    const entry = held.get(lease);
    return entry ? check(entry.hint, entry.request, current, entry.size) : {kind:'fenced'};
  }

  function retire(lease) {
    if (!held.has(lease)) return false;
    used -= held.get(lease).size;
    held.delete(lease);
    return true;
  }

  return {admit, recheck, retire, usage: () => ({slots:held.size, bytes:used})};
}
