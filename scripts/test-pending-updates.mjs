// PendingUpdates: rollback and blocking for queued bead updates (useUpdateBead).
// Pure class test; no server, no project data. Run: node scripts/test-pending-updates.mjs (Node 22.18+).
import assert from 'node:assert/strict';
import { PendingUpdates } from '../lib/pending-updates.ts';

let count = 0;
const test = (name, fn) => {
  fn();
  count++;
  console.log(`ok - ${name}`);
};

const bead = { id: 'b1', description: '- [ ] one\n- [ ] two', priority: 2, title: 'T' };
const ONE = '- [x] one\n- [ ] two';
const BOTH = '- [x] one\n- [x] two';

test('two updates that succeed leave nothing queued', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b1', { description: BOTH }, { ...bead, description: ONE });
  assert.equal(p.size, 2);
  assert.equal(p.isBlocked(b), false);
  p.confirm(a);
  p.confirm(b);
  assert.equal(p.size, 0);
});

test('A fails, so B on the same field is blocked and the field goes back to the server value', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b1', { description: BOTH }, { ...bead, description: ONE });
  assert.deepEqual(p.fail(a), { description: bead.description });
  assert.equal(p.isBlocked(b), true, 'B contains the failed change of A, so it must not be sent');
  assert.deepEqual(p.fail(b), { description: bead.description });
  assert.equal(p.size, 0);
});

test('A and B both fail: B does not put back the text of A (the case in #129)', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b1', { description: BOTH }, { ...bead, description: ONE });
  p.fail(a);
  const restore = p.fail(b);
  assert.notEqual(restore.description, ONE);
  assert.equal(restore.description, bead.description);
});

test('A succeeds and B fails: the field goes back to the value of A', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b1', { description: BOTH }, { ...bead, description: ONE });
  p.confirm(a);
  assert.deepEqual(p.fail(b), { description: ONE });
});

test('a failure keeps a later update of another field', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b1', { priority: 0 }, { ...bead, description: ONE });
  assert.deepEqual(p.fail(a), { description: bead.description });
  assert.equal(p.isBlocked(b), false);
  assert.deepEqual(p.overlay([bead]), [{ ...bead, priority: 0 }]);
});

test('a failure in the middle restores the last valid value, not the first', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { priority: 1 }, bead);
  const b = p.begin('b1', { priority: 0 }, { ...bead, priority: 1 });
  p.confirm(a);
  const c = p.begin('b1', { priority: 3 }, { ...bead, priority: 0 });
  assert.deepEqual(p.fail(b), { priority: 1 }, 'B failed after A was accepted');
  assert.equal(p.isBlocked(c), true);
});

test('blocking follows a shared field to the next update', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b1', { description: BOTH, title: 'U' }, bead);
  const c = p.begin('b1', { title: 'V' }, bead);
  assert.deepEqual(p.fail(a), { description: bead.description, title: bead.title });
  assert.equal(p.isBlocked(b), true);
  assert.equal(p.isBlocked(c), true, 'C touches title, which blocked B also changed');
});

test('an earlier update is not blocked by a later failure', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b1', { description: BOTH }, bead);
  p.fail(b);
  assert.equal(p.isBlocked(a), false);
});

test('updates of other beads are independent', () => {
  const p = new PendingUpdates();
  const other = { id: 'b2', description: 'x', priority: 2, title: 'O' };
  const a = p.begin('b1', { description: ONE }, bead);
  const b = p.begin('b2', { description: 'y' }, other);
  p.fail(a);
  assert.equal(p.isBlocked(b), false);
  assert.deepEqual(p.overlay([bead, other]), [bead, { ...other, description: 'y' }]);
});

test('overlay applies valid queued patches in order and skips blocked ones', () => {
  const p = new PendingUpdates();
  const a = p.begin('b1', { description: ONE }, bead);
  p.begin('b1', { description: BOTH }, bead);
  assert.deepEqual(p.overlay([bead]), [{ ...bead, description: BOTH }]);
  p.fail(a);
  assert.deepEqual(p.overlay([bead]), [bead], 'the blocked update is not shown');
});

test('overlay does not change the input and returns it unchanged when nothing is queued', () => {
  const p = new PendingUpdates();
  const input = [bead];
  assert.deepEqual(p.overlay(input), input);
  p.begin('b1', { priority: 0 }, bead);
  p.overlay(input);
  assert.equal(input[0].priority, 2);
});

test('an unknown sequence number is ignored', () => {
  const p = new PendingUpdates();
  assert.equal(p.fail(99), undefined);
  p.confirm(99);
  assert.equal(p.isBlocked(99), false);
  assert.equal(p.size, 0);
});

test('a bead that is not in the cache restores undefined', () => {
  const p = new PendingUpdates();
  const a = p.begin('missing', { priority: 0 }, undefined);
  assert.deepEqual(p.fail(a), { priority: undefined });
});

console.log(`PASS PendingUpdates (${count} cases)`);
