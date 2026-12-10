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
