import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxMoved, marksOf, stretched, thumbOf, type Mark } from './screening-model.ts';

const region = (time: number, x: number) => ({ kind: 'region' as const, time, box: { x, y: 10, w: 100, h: 50 }, clipIds: [], texts: [] });

test('the boxes just drawn or moved are shown so until the message has them, each under its number', () => {
  const draft: Mark[] = [{ n: 1, ref: { kind: 'time', time: 2 } }, { n: 3, ref: region(1, 10) }];
  assert.equal(marksOf(draft, []), draft);
  assert.deepEqual(marksOf(draft, [{ ref: region(1, 40), instead: region(1, 10) }]).map((m) => [m.n, m.ref.kind === 'region' && m.ref.box.x]), [[1, false], [3, 40]]);
  /* moved again before the message had the first move */
  assert.deepEqual(marksOf(draft, [{ ref: region(1, 40), instead: region(1, 10) }, { ref: region(2, 60), instead: region(1, 40) }]).at(-1), { n: 3, ref: region(2, 60) });
  assert.deepEqual(marksOf(draft, [{ ref: region(5, 0), instead: null }]).at(-1), { n: 4, ref: region(5, 0) });
  /* the message has it already; the one moved was taken out of it meanwhile */
  assert.equal(marksOf(draft, [{ ref: region(1, 10), instead: null }]).length, 2);
  assert.deepEqual(marksOf([draft[0]!], [{ ref: region(1, 40), instead: region(1, 10) }]), [draft[0]]);
});

test('a box moved stays inside the picture; drawn out, the side held goes with the pointer, never past the other', () => {
  const stage = { w: 1000, h: 500 }, box = { x: 100, y: 100, w: 200, h: 100 };
  assert.deepEqual(boxMoved(box, null, 30.4, -20.6, stage, 10), { x: 130, y: 79, w: 200, h: 100 });
  assert.deepEqual(boxMoved(box, null, 5000, 5000, stage, 10), { x: 800, y: 400, w: 200, h: 100 });
  assert.deepEqual(boxMoved(box, null, -5000, -5000, stage, 10), { x: 0, y: 0, w: 200, h: 100 });
  assert.deepEqual(boxMoved(box, { x: 1, y: 1 }, 50, 5000, stage, 10), { x: 100, y: 100, w: 250, h: 400 });
  assert.deepEqual(boxMoved(box, { x: -1, y: 0 }, -50, 70, stage, 10), { x: 50, y: 100, w: 250, h: 100 });
  assert.deepEqual(boxMoved(box, { x: -1, y: -1 }, 5000, 5000, stage, 10), { x: 290, y: 190, w: 10, h: 10 });
  assert.deepEqual(boxMoved(box, { x: 0, y: 1 }, 0, -5000, stage, 10), { x: 100, y: 100, w: 200, h: 10 });
  /* one smaller than the least is not made larger by being held */
  assert.deepEqual(boxMoved({ x: 0, y: 0, w: 4, h: 4 }, { x: 1, y: 1 }, 0, 0, stage, 10), { x: 0, y: 0, w: 4, h: 4 });
});

test('the bar under the strip: as wide as what is shown of the film, wide enough to hold, and from end to end', () => {
  assert.deepEqual(thumbOf({ from: 0, span: 60 }, 60, 600, 48), { left: 0, width: 600 }, 'the whole film');
  assert.deepEqual(thumbOf({ from: 15, span: 30 }, 60, 600, 48), { left: 150, width: 300 });
  assert.deepEqual(thumbOf({ from: 0, span: 1 }, 600, 600, 48), { left: 0, width: 48 });
  assert.deepEqual(thumbOf({ from: 599, span: 1 }, 600, 600, 48), { left: 552, width: 48 }, 'at the end of the film it is at the end of the bar');
});

test('an end of it dragged: the other stays, no shorter than the least, on the film', () => {
  const view = { from: 10, span: 20 };
  assert.deepEqual(stretched(view, 'start', 5, 60, 1), { from: 15, span: 15 });
  assert.deepEqual(stretched(view, 'end', -5, 60, 1), { from: 10, span: 15 });
  assert.deepEqual(stretched(view, 'start', 50, 60, 1), { from: 29, span: 1 });
  assert.deepEqual(stretched(view, 'end', -50, 60, 1), { from: 10, span: 1 });
  assert.deepEqual([stretched(view, 'start', -50, 60, 1), stretched(view, 'end', 90, 60, 1)], [{ from: 0, span: 30 }, { from: 10, span: 50 }]);
});
