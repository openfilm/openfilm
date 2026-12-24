import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeTip } from './tip-place.ts';

const room = { width: 1000, height: 700 };
const tip = { width: 200, height: 38 };

test('words stand beside what they are about, their arrow at its middle', () => {
  const under = placeTip({ left: 400, top: 100, width: 100, height: 30 }, tip, 'under', room);
  assert.deepEqual(under, { side: 'under', left: 350, top: 142, at: 100 });
  const right = placeTip({ left: 20, top: 300, width: 180, height: 28 }, tip, 'right', room);
  assert.deepEqual(right, { side: 'right', left: 212, top: 295, at: 19 });
});

test('at the window’s edge they stay inside it, the arrow still at what it is about', () => {
  const corner = placeTip({ left: 940, top: 20, width: 40, height: 28 }, tip, 'under', room);
  assert.equal(corner.left, 790);
  assert.equal(corner.at, 170);
});

test('with no room at one side they stand at the other', () => {
  assert.equal(placeTip({ left: 400, top: 650, width: 40, height: 40 }, tip, 'under', room).side, 'over');
  assert.equal(placeTip({ left: 400, top: 4, width: 40, height: 40 }, tip, 'over', room).side, 'under');
  assert.equal(placeTip({ left: 900, top: 300, width: 80, height: 28 }, tip, 'right', room).side, 'left');
});

test('in a picture they stand at its foot', () => {
  assert.deepEqual(placeTip({ left: 100, top: 50, width: 800, height: 450 }, tip, 'in', room), { side: 'in', left: 400, top: 442, at: 100 });
});
