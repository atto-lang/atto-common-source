// Experimental bounded host reference; not wired to production MIR.
// Descriptors must originate from checked compiler IR, never guest metadata.
// A signature is a canonical, collision-free identity for the full checked
// calling contract (types, ABI, ownership, effects, linkage context).
// The returned chain is a rewrite proposal, not authorization to drop symbols.
export function resolveForwardingCall(functions, start, maxHops = 64) {
  if (!(functions instanceof Map) || !Number.isSafeInteger(maxHops) || maxHops < 1 || maxHops > 4096 || typeof start !== "string") return null;
  const first = functions.get(start);
  const valid = f => f && typeof f.signature === "string" && f.signature.length > 0 && f.direct === true;
  if (!valid(first)) return null;
  const seen = new Set();
  const chain = [];
  let id = start;
  for (;;) {
    if (seen.has(id)) return null;
    seen.add(id);
    const f = functions.get(id);
    if (!valid(f) || f.signature !== first.signature) return null;
    if (f.kind === "body") return chain.length ? { target: id, chain } : null;
    if (f.kind !== "forward" || chain.length >= maxHops ||
        f.identityArguments !== true || f.identityReturn !== true ||
        f.noExtraOperations !== true || f.ownershipEquivalent !== true ||
        f.effectsEquivalent !== true || f.frameUnobservable !== true ||
        f.linkagePermits !== true || typeof f.target !== "string") return null;
    chain.push(id);
    id = f.target;
  }
}

// Call-site admission is separate from chain resolution and symbol deletion.
export function planForwardingCall(functions, call, admit, maxHops = 64) {
  // Inputs are trusted checked-IR data records; admit is a pure compiler checker,
  // not a guest callback. This reference does not extract or validate real MIR.
  if (!(functions instanceof Map) || !call || typeof admit !== "function" ||
      call.direct !== true || call.framePolicy !== "elide" ||
      typeof call.caller !== "string" || !call.caller ||
      typeof call.site !== "string" || !call.site ||
      typeof call.target !== "string" || !call.target ||
      typeof call.signature !== "string" || !call.signature ||
      !Array.isArray(call.operands)) return null;
  const operands = Array.from(call.operands);
  if (!operands.every(id => typeof id === "string" && id.length > 0)) return null;
  if (functions.get(call.target)?.signature !== call.signature) return null;
  const original = Object.freeze({...call, operands:Object.freeze(operands)});
  const resolution = resolveForwardingCall(functions, original.target, maxHops);
  if (!resolution) return null;
  const candidate = Object.freeze({...original, target:resolution.target});
  try {
    if (admit(original) !== true || admit(candidate) !== true) return null;
  } catch {
    return null;
  }
  return Object.freeze({call:candidate, chain:Object.freeze([...resolution.chain])});
}
