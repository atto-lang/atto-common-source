import test from 'node:test';
import assert from 'node:assert/strict';
import {AddressRegistry} from '../src/theatre-address-registry.mjs';

test('transfer moves one name and fences old sends, expiry and ABA', () => {
  const r = new AddressRegistry(() => true);
  const a = r.bind('payments.primary', 'A', 'Pay');
  const second = r.bind('billing.processor', 'A', 'Pay');
  assert.throws(() => r.bind(a.name, 'B', 'Pay'), /occupied/);
  const admitted = r.admit(r.resolve(a.name));
  const b = r.transfer_address(a, 'B');
  assert.equal(admitted, 'A');
  assert.equal(r.admit(r.resolve(a.name)), 'B');
  assert.equal(r.admit(second), 'A');
  assert.deepEqual(r.addresses('A').items, [second.name]);
  assert.deepEqual(r.addresses('B').items, [a.name]);
  assert.throws(() => r.admit(a), /stale/);
  const back = r.transfer_address(b, 'A');
  assert.throws(() => r.unbind(a), /stale/);
  assert.throws(() => r.transfer_address(a, 'C'), /stale/);
  r.unbind(back);
  assert.throws(() => r.resolve(a.name), /unavailable/);
  r.bind(a.name, 'A', 'Pay');
  assert.throws(() => r.admit(back), /stale/);
  assert.equal(r.admit(second), 'A');
});

test('scope, protocol, revocation and receipt identity', () => {
  let allowed = true;
  const r = new AddressRegistry((op, name, id, protocol) =>
    !(op === 'send' && !allowed) && !(id === 'B' && protocol === 'Pay'));
  const a = r.bind('pay', 'A', 'Pay');
  assert.throws(() => r.transfer_address(a, 'B'), /denied/);
  assert.equal(r.resolve('pay'), a);
  assert.deepEqual(r.addresses('B').items, []);
  assert.throws(() => r.unbind({...a}), /stale/);
  const other = new AddressRegistry(() => true);
  other.bind('pay', 'A', 'Pay');
  assert.throws(() => other.admit(a), /stale/);
  allowed = false;
  assert.throws(() => r.admit(a), /denied/);
});

test('reverse lookup filters private names and invalidates old pages', () => {
  const r = new AddressRegistry((op, name) => op !== 'inspect' || name !== 'private');
  for (const name of ['one', 'private', 'two']) r.bind(name, 'A', 'Pay');
  const first = r.addresses('A', null, 1);
  assert.deepEqual(first.items, ['one']);
  assert.deepEqual(r.addresses('A', first.cursor).items, ['two']);
  assert.throws(() => r.addresses('A', null, 0), /limit/);
  r.unbind(r.resolve('one'));
  assert.throws(() => r.addresses('A', first.cursor), /stale/);
  assert.deepEqual(r.addresses('A').items, ['two']);
});
