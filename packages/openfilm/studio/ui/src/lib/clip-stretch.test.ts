import assert from 'node:assert/strict';
import test from 'node:test';
import { cameToEnd, carried, framesOn, LEAST, marked, momentOf, playsFrom } from './clip-stretch.ts';

const FPS = 25;
const LONG = 10;

test('an end is carried to a frame\'s edge, and all of the clip is no part of it', () => {
  assert.deepEqual(carried(null, 'from', 2.013, LONG, FPS), { from: 2, to: 10 });
  assert.deepEqual(carried({ from: 2, to: 10 }, 'to', 5.03, LONG, FPS), { from: 2, to: 5.04 });
  assert.equal(carried({ from: 2, to: 10 }, 'from', -3, LONG, FPS), null);
  assert.equal(carried(null, 'to', 11, LONG, FPS), null);
});

test('the ends never pass each other, and leave something to see', () => {
  const at = carried({ from: 2, to: 5 }, 'from', 9, LONG, FPS)!;
  assert.ok(Math.abs(at.to - at.from - LEAST) < 1e-9);
  assert.equal(at.to, 5);
  const back = carried({ from: 2, to: 5 }, 'to', 0, LONG, FPS)!;
  assert.ok(Math.abs(back.to - back.from - LEAST) < 1e-9);
  /* a clip shorter than that is all there is of it */
  assert.equal(carried(null, 'from', 0.05, 0.1, FPS), null);
});

test('marked at the playhead, the frame in sight is in it', () => {
  assert.deepEqual(marked(null, 'from', 2.02, LONG, FPS), { from: 2, to: 10 });
  assert.deepEqual(marked({ from: 2, to: 10 }, 'to', 5.02, LONG, FPS), { from: 2, to: 5.04 });
  /* past the other end: from here to the clip's own */
  assert.deepEqual(marked({ from: 2, to: 5 }, 'from', 7, LONG, FPS), { from: 7, to: 10 });
  assert.deepEqual(marked({ from: 6, to: 8 }, 'to', 3, LONG, FPS), { from: 0, to: 3.04 });
});

test('a frame on is the next one, whatever moment of this one it is', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  near(framesOn(2, 1, LONG, FPS), 2.06);
  near(framesOn(2.039, 1, LONG, FPS), 2.06);
  near(framesOn(2.06, -1, LONG, FPS), 2.02);
  near(framesOn(0, -1, LONG, FPS), 0.02);
  near(framesOn(9.99, 1, LONG, FPS), 9.98);
});

test('it plays on from where it is, and at the end of its part from the beginning of that', () => {
  const part = { from: 2, to: 5 };
  assert.equal(playsFrom(7, null, FPS), 7);
  assert.equal(playsFrom(3, part, FPS), 3);
  assert.equal(playsFrom(4.98, part, FPS), 2, 'on its last frame');
  assert.equal(playsFrom(5, part, FPS), 2);
  /* gone to by hand: from there */
  assert.equal(playsFrom(1, part, FPS), 1);
  assert.equal(playsFrom(8, part, FPS), 8);
});

test('it stops as it comes to the end of its part, not when it is put past it', () => {
  const part = { from: 2, to: 5 };
  assert.equal(cameToEnd(4.9, 4.99, part, FPS), true);
  assert.equal(cameToEnd(4.9, 4.94, part, FPS), false);
  assert.equal(cameToEnd(7, 7.02, part, FPS), false);
  assert.equal(cameToEnd(4.9, 5.1, null, FPS), false);
});

test('a moment is told to a tenth', () => {
  assert.equal(momentOf(0), '0:00.0');
  assert.equal(momentOf(5.06), '0:05.0');
  assert.equal(momentOf(65.3), '1:05.3');
  assert.equal(momentOf(3725.35), '1:02:05.3');
});
