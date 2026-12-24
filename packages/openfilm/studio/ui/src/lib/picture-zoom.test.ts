import assert from 'node:assert/strict';
import test from 'node:test';
import { held, isLarger, mostOf, nearer, nearOf, stepped, wholeOf } from './picture-zoom.ts';

const photo = { w: 4000, h: 3000 };
const room = { w: 1000, h: 600 };

test('all of a picture is in sight, and a small one is not made larger than it is', () => {
  assert.equal(wholeOf(photo, room), 0.2);
  assert.equal(wholeOf({ w: 400, h: 300 }, room), 1);
  assert.equal(nearOf(0.2), 1, 'from all of a photo to its own size');
  assert.equal(nearOf(1), 2, 'a small one is its own size already');
  assert.equal(mostOf(0.2), 4);
});

test('what is under the pointer stays under it', () => {
  const at = { x: 120, y: -80 };
  const from = { scale: 0.5, x: 40, y: 30 };
  const to = nearer(from, 1, at, photo, room);
  /* the dot of the picture under the pointer, before and after */
  const dot = (look: typeof from) => [(at.x - look.x) / look.scale, (at.y - look.y) / look.scale];
  assert.deepEqual(dot(to), dot(from));
});

test('it can not be carried out of the room, nor made smaller than all of it', () => {
  assert.deepEqual(held({ scale: 1, x: 9000, y: -9000 }, photo, room), { scale: 1, x: 1500, y: -1200 });
  const back = nearer({ scale: 1, x: 1500, y: -1200 }, 0.01, { x: 0, y: 0 }, photo, room);
  assert.equal(back.scale, 0.2);
  assert.equal(Math.abs(back.x) + Math.abs(back.y), 0, 'all of it stands in the middle');
  assert.equal(isLarger(back, photo, room), false);
  assert.equal(isLarger({ scale: 0.3, x: 0, y: 0 }, photo, room), true);
});

test('a press nearer stops at its own size on the way', () => {
  assert.equal(stepped(0.9, true), 1);
  assert.equal(stepped(1, true), 1.25);
  assert.equal(stepped(1.1, false), 1);
  assert.equal(stepped(1, false), 0.8);
  assert.equal(stepped(2, true), 2.5);
});
