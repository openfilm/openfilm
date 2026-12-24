import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT_ROOM, huggingBox, type WordsShape } from './text-box.ts';

const shape = { x: 496, y: 465, w: 929, h: 151 };
const stage = { w: 1920, h: 1080 };
const line = (own: Partial<WordsShape>): WordsShape => ({ w: 500, h: 108, font: 94, room: TEXT_ROOM, stands: 'line', ...own });
const middle = (box: { x: number; y: number; w: number; h: number }) => [box.x + box.w / 2, box.y + box.h / 2];
const near = (a: number[], b: number[]) => a.every((n, i) => Math.abs(n - b[i]!) <= 1);

test('a line of words goes in hugged: as wide as the words with room each side, its middle and height kept', () => {
  const { box, vh } = huggingBox(shape, line({}), stage);
  assert.equal(box.w, Math.round(500 + 2 * (TEXT_ROOM * 94 + 0.04 * 500)));
  assert.deepEqual([box.h, box.y, vh], [151, 465, null]);
  assert.ok(near(middle(box), middle(shape)), 'the same middle');
  assert.deepEqual(huggingBox(shape, line({ w: 2000 }), stage), { box: shape, vh: null }, 'words wider than the shape: the shape (the page fits them)');
  assert.deepEqual(huggingBox(shape, line({ w: 0 }), stage), { box: shape, vh: null }, 'not measured: the shape');
});

test('a box behind the words, a glow: the box is as tall as they need, the words as large', () => {
  const { box, vh } = huggingBox(shape, line({ h: 170, room: 0.4 }), stage);
  assert.equal(box.h, Math.round(170 + 0.8 * 94));
  assert.ok(Math.abs((vh! / 100) * box.h - 94) < 0.1);
  assert.ok(near(middle(box), middle(shape)));
});

test('columns and an arc go in whole, on the picture, their words as large as they can be', () => {
  const columns = huggingBox(shape, line({ w: 108, h: 500, stands: 'columns' }), stage);
  assert.equal(columns.box.h, Math.round(500 + 2 * TEXT_ROOM * 94 + 0.08 * 500));
  assert.ok(Math.abs((columns.vh! / 100) * columns.box.h - 94) < 0.1);
  assert.ok(near(middle(columns.box), middle(shape)));
  const long = huggingBox(shape, line({ w: 108, h: 3000, stands: 'columns' }), stage);
  assert.ok(long.box.h <= 0.9 * stage.h + 1 && (long.vh! / 100) * long.box.h < 40, 'smaller, all of them on the picture');
  /* a line low on the picture turned to columns stays on it */
  const low = huggingBox({ ...shape, y: 880 }, line({ w: 108, h: 500, stands: 'columns' }), stage);
  assert.equal(low.box.y + low.box.h, stage.h);
  const arc = huggingBox(shape, line({ w: 700, h: 420, stands: 'arc' }), stage);
  assert.ok(arc.box.h > 420 && arc.box.w > 700);
});
