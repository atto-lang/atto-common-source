import { planForwardingCall } from "./forwarding-call-elimination-v1.mjs";

// Trusted immutable checked-IR snapshot; pure synchronous checker.
// Return a candidate snapshot, not a concurrent commit or symbol deletion.
export function publishForwardingBatch(snapshot, expectedRevision, sites, admit, maxHops = 64) {
  if (!snapshot || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      snapshot.revision === Number.MAX_SAFE_INTEGER || snapshot.revision !== expectedRevision ||
      !(snapshot.functions instanceof Map) || !Array.isArray(snapshot.calls) ||
      snapshot.calls.length > 4096 || !Array.isArray(sites) || sites.length < 1 ||
      sites.length > 256 || typeof admit !== "function") return snapshot;
  const identities = new Set();
  for (const call of snapshot.calls) {
    if (!call || typeof call.caller !== "string" || !call.caller ||
        typeof call.site !== "string" || !call.site) return snapshot;
    const identity = JSON.stringify([call.caller, call.site]);
    if (identities.has(identity)) return snapshot;
    identities.add(identity);
  }
  const selected = new Set();
  const replacements = new Map();
  for (const index of sites) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= snapshot.calls.length ||
        selected.has(index)) return snapshot;
    selected.add(index);
    const proposal = planForwardingCall(snapshot.functions, snapshot.calls[index], admit, maxHops);
    if (!proposal) return snapshot;
    replacements.set(index, proposal.call);
  }
  const calls = Object.freeze(snapshot.calls.map((call,index) => replacements.get(index) ?? call));
  return Object.freeze({...snapshot, revision:snapshot.revision+1, calls});
}
