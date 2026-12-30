import test from 'node:test';
import assert from 'node:assert/strict';
import { admit } from '../src/durable-boundary-v1.mjs';
const guard = { actor: 'shop/a', incarnation: 1, epoch: 2, revision: 0 };
for (const operation of ['checkpoint!', 'fork!', 'migrate!']) {
  const facts = { operation, suspends: true, criticalDepth: 0, exclusiveBorrows: 0,
    persistable: true, authorized: true, supervised: true, expected: guard,
    current: {...guard}, consistentCut: true };
  if (operation === 'fork!') Object.assign(facts, {freshIdentity:true, copiesPendingEffects:false});
  if (operation === 'migrate!') Object.assign(facts, {admissionClosed:true, otherInFlight:0,
    effectsReconciled:true, destinationAuthorized:true});
  test(operation, () => {
    assert.equal(admit(facts), 'eligible');
    for (const key of Object.keys(facts)) {
      assert.notEqual(admit({...facts, [key]:undefined}), 'eligible', key);
    }
    for (const [key,value] of Object.entries({...guard, actor:'shop/b', incarnation:2, epoch:3, revision:1})) {
      assert.equal(admit({...facts,current:{...guard,[key]:value}}), 'stale');
    }
    for (const patch of [{criticalDepth:1},{exclusiveBorrows:1},{authorized:false},{suspends:false},
      {expected:{},current:{}},{consistentCut:false}]) assert.notEqual(admit({...facts,...patch}), 'eligible');
    if (operation === 'fork!') assert.equal(admit({...facts,copiesPendingEffects:true}), 'fork');
    if (operation === 'migrate!') assert.equal(admit({...facts,otherInFlight:1}), 'migration');
  });
}
