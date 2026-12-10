import { publishForwardingBatch } from "./forwarding-batch-publication-v1.mjs";

// Single compiler owner, trusted immutable snapshots and pure synchronous checker.
// No shared-memory synchronization or production MIR authority is implied.
export function createForwardingPublisher(initial) {
  let current = initial;
  const pending = new WeakMap();
  return Object.freeze({
    snapshot: () => current,
    prepare(sites, admit, maxHops = 64) {
      const base = current;
      const candidate = publishForwardingBatch(base, base.revision, sites, admit, maxHops);
      if (candidate === base || current !== base) return null;
      const ticket = Object.freeze({});
      pending.set(ticket, {base, candidate});
      return ticket;
    },
    commit(ticket) {
      const proposal = pending.get(ticket);
      if (!proposal) return false;
      pending.delete(ticket);
      if (current !== proposal.base) return false;
      current = proposal.candidate;
      return true;
    },
    discard(ticket) {
      return pending.delete(ticket);
    }
  });
}
