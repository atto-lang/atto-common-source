// Test-only IPC driver. Authority lives in this process, independent of the hint.
import { create_receiver } from '../../src/theatre-route-policy-v1.mjs';

const receiver = create_receiver({tenant:'t', service:'s', endpoint:'a', slots:2, bytes:5});
const current = {tenant:'t', service:'s', protocol:'p', generation:2, actor:'account-7', principal:'alice',
  owner:'a', epoch:7, now:12, expires_at:40, deadline:30, authorized:true,
  graph_allowed:true, capable:true, compatible:true, ready:true, draining:false};
let oldLease;
process.on('message', ({control, hint, request}) => {
  if (control === 'handoff') {
    current.epoch++;
    return process.send('moved');
  }
  if (control === 'drained') return process.send(receiver.retire(oldLease));
  const result = receiver.admit(hint, request, current, Buffer.from('abc'));
  if (current.epoch === 7 && result.kind === 'admitted') oldLease = result.lease;
  process.send(result.kind);
});
