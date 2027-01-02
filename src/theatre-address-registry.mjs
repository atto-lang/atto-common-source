// Host reference for std.theatre.ensemble.registry, chapter 20 section 2.1.
// One trusted scope per instance. Inputs are validated logical IDs (strings).
// Object identity models non-reusable receipts. No wire, lease clock or consensus.
// authorize is a trusted synchronous, pure policy predicate.
export class AddressRegistry {
  #bindings = new Map();
  #names = new Map();
  #authorize;
  #snapshot = Symbol();

  constructor(authorize) {
    this.#authorize = authorize;
  }

  #check(action, name, id, protocol) {
    if (this.#authorize(action, name, id, protocol) !== true) throw Error('denied');
  }

  #current(receipt) {
    if (!receipt || this.#bindings.get(receipt.name) !== receipt) throw Error('stale');
  }

  #replace(name, previous, next) {
    if (previous) {
      const names = this.#names.get(previous.id);
      names.delete(name);
      if (!names.size) this.#names.delete(previous.id);
      this.#bindings.delete(name);
    }
    if (next) {
      this.#bindings.set(name, next);
      if (!this.#names.has(next.id)) this.#names.set(next.id, new Set());
      this.#names.get(next.id).add(name);
    }
    this.#snapshot = Symbol();
    return next;
  }

  bind(name, id, protocol) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/.test(name)
        || name.length > 128) throw Error('invalid name');
    this.#check('bind', name, id, protocol);
    if (this.#bindings.has(name)) throw Error('occupied');
    return this.#replace(name, null, Object.freeze({name, id, protocol}));
  }

  transfer_address(receipt, id) {
    this.#current(receipt);
    const {name, protocol} = receipt;
    this.#check('transfer', name, receipt.id, protocol);
    this.#check('bind', name, id, protocol);
    return this.#replace(name, receipt, Object.freeze({name, id, protocol}));
  }

  unbind(receipt) {
    this.#current(receipt);
    this.#check('unbind', receipt.name, receipt.id, receipt.protocol);
    this.#replace(receipt.name, receipt, null);
  }

  resolve(name) {
    const entry = this.#bindings.get(name);
    if (!entry) throw Error('unavailable');
    this.#check('resolve', name, entry.id, entry.protocol);
    return entry;
  }

  admit(receipt) {
    this.#current(receipt);
    this.#check('send', receipt.name, receipt.id, receipt.protocol);
    return receipt.id;
  }

  addresses(id, cursor = null, limit = 32) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 128) throw Error('limit');
    if (cursor && (cursor.snapshot !== this.#snapshot || cursor.id !== id ||
        !Number.isSafeInteger(cursor.offset) || cursor.offset < 0)) throw Error('stale');
    const names = this.#names.get(id) ?? new Set();
    const items = [];
    let offset = 0;
    for (const name of names) {
      if (offset < (cursor?.offset ?? 0)) { offset++; continue; }
      const {protocol} = this.#bindings.get(name);
      if (this.#authorize('inspect', name, id, protocol) === true) items.push(name);
      offset++;
      if (items.length === limit) break;
    }
    return {items, cursor: offset < names.size
      ? Object.freeze({snapshot: this.#snapshot, id, offset}) : null};
  }
}
