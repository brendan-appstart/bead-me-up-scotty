// mergeVisibleOrder: a reorder with some cards hidden must keep the ranks of the hidden cards.
// Pure function test; no server, no project data. Run: node scripts/test-column-order.mjs (Node 22.18+).
import assert from 'node:assert/strict';
import { mergeVisibleOrder } from '../lib/column-order.ts';

const cases = [
  {
    name: 'no hidden cards: the result is the visible reorder',
    stored: ['a', 'b', 'c'],
    before: ['a', 'b', 'c'],
    after: ['c', 'a', 'b'],
    want: ['c', 'a', 'b'],
  },
  {
    name: 'hidden cards keep their exact slots',
    stored: ['a', 'h1', 'b', 'h2', 'c'],
    before: ['a', 'b', 'c'],
    after: ['c', 'a', 'b'],
    want: ['c', 'h1', 'a', 'h2', 'b'],
  },
  {
    name: 'a hidden card at the start and the end stays there',
    stored: ['h1', 'a', 'b', 'h2'],
    before: ['a', 'b'],
    after: ['b', 'a'],
    want: ['h1', 'b', 'a', 'h2'],
  },
  {
    name: 'no stored order: the visible reorder is the order',
    stored: undefined,
    before: ['a', 'b', 'c'],
    after: ['b', 'c', 'a'],
    want: ['b', 'c', 'a'],
  },
  {
    name: 'visible cards with no rank go after the ranked ones, as they render',
    stored: ['a', 'h1'],
    before: ['a', 'x', 'y'],
    after: ['y', 'a', 'x'],
    want: ['y', 'h1', 'a', 'x'],
  },
  {
    name: 'stored IDs that are no longer in the column stay as hidden slots',
    stored: ['gone', 'a', 'b'],
    before: ['a', 'b'],
    after: ['b', 'a'],
    want: ['gone', 'b', 'a'],
  },
  {
    name: 'a duplicate in the stored order is written once',
    stored: ['a', 'h1', 'a', 'b'],
    before: ['a', 'b'],
    after: ['b', 'a'],
    want: ['b', 'h1', 'a'],
  },
  {
    name: 'an ID in after that was not visible before is ignored',
    stored: ['a', 'b'],
    before: ['a', 'b'],
    after: ['b', 'stray', 'a'],
    want: ['b', 'a'],
  },
  {
    name: 'an ID missing from after leaves its slot out instead of guessing',
    stored: ['a', 'h1', 'b', 'c'],
    before: ['a', 'b', 'c'],
    after: ['c', 'a'],
    want: ['c', 'h1', 'a'],
  },
];

for (const { name, stored, before, after, want } of cases) {
  const storedCopy = stored && [...stored];
  const got = mergeVisibleOrder(stored, before, after);
  assert.deepEqual(got, want, name);
  assert.deepEqual(stored, storedCopy, `${name}: the stored order is not changed in place`);
  assert.equal(new Set(got).size, got.length, `${name}: no ID appears twice`);
}

// The old handler wrote only the visible IDs, so every hidden rank was lost.
const stored = ['h1', 'a', 'h2', 'b', 'h3'];
const merged = mergeVisibleOrder(stored, ['a', 'b'], ['b', 'a']);
for (const hidden of ['h1', 'h2', 'h3']) {
  assert.equal(merged.indexOf(hidden), stored.indexOf(hidden), `${hidden} keeps its rank after a filtered reorder`);
}

console.log(`PASS mergeVisibleOrder (${cases.length + 1} cases)`);
