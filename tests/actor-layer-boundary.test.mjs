import assert from 'node:assert/strict';
import test from 'node:test';
import {inspectAtto} from '../src/library-layers.mjs';

for (const layer of ['core','alloc','std']) {
  test(layer + ' excludes actor platform operations', () => {
    for (const source of ['val w = spawn Worker();', 'mailbox.send(1);',
      'define actor Worker as end', 'supervisor.stop();', 'ActorGroup.join();']) {
      assert.throws(() => inspectAtto(source, layer), /E_LIBRARY_RUNTIME/);
    }
    assert.doesNotThrow(() => inspectAtto('// spawn Worker();\nreturn "mailbox";', layer));
  });
}

test('hosted async adapters remain distinct from actor spawning', () => {
  for (const layer of ['core', 'alloc']) {
    assert.throws(() => inspectAtto('await work();', layer), /E_LIBRARY_RUNTIME/);
    assert.throws(() => inspectAtto('stdio.println(1);', layer), /E_LIBRARY_HOST/);
  }
  assert.throws(() => inspectAtto('new Buffer();', 'core'), /E_LIBRARY_ALLOCATION/);
  assert.doesNotThrow(() => inspectAtto('await work(); stdio.println(1);', 'std'));
});
