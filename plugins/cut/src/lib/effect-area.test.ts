import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaCss, areaRect, draggedArea, pictureFrame, pictureRect, type PictureIn } from './effect-area.ts';

const BOX = { w: 400, h: 200 };
const all: PictureIn = { x: 0, y: 0, w: 1, h: 1, across: [1, 0], down: [0, 1] };
const close = (a: number, b: number, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
const rect = (r: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number) => {
  close(r.x, x); close(r.y, y); close(r.w, w); close(r.h, h);
};

test('the picture in its box: all of it before the preview has said, then letterboxed or cropped as it is drawn', () => {
  rect(pictureRect(BOX, 0, null), 0, 0, 400, 200);
  rect(pictureRect(BOX, 0, { ...all, x: 0.25, w: 0.5 }), 100, 0, 200, 200);
  rect(pictureRect(BOX, 0, { ...all, y: -0.5, h: 2 }), 0, -100, 400, 400);
});

test('a mirrored picture runs the other way, turned or not', () => {
  const off = { ...all, x: 0.1, w: 0.5 };
  rect(pictureRect(BOX, 0, { ...off, across: [-1, 0] }), 360, 0, -200, 200);
  /* turned a quarter: across points down, and is not mirrored for that */
  rect(pictureRect(BOX, 90, { ...off, across: [0, 1], down: [-1, 0] }), 40, 0, 200, 200);
  rect(pictureRect(BOX, 90, { ...off, across: [0, -1], down: [-1, 0] }), 360, 0, -200, 200);
  rect(pictureRect(BOX, 180, { ...off, across: [1, 0], down: [0, 1] }), 360, 200, -200, -200);
  /* made smaller or larger, it is the same way round */
  rect(pictureRect(BOX, 30, { ...all, across: [0.4 * Math.cos(Math.PI / 6), 0.2], down: [-0.2, 0.4 * Math.cos(Math.PI / 6)] }), 0, 0, 400, 200);
});

test('each area in its box', () => {
  const pic = pictureRect(BOX, 0, all);
  rect(areaRect('bodyLegs', [0.5, 0.9], pic), 0, 100, 400, 80);
  rect(areaRect('bodySlim', [0.5, 0.5, 0.5, 0.6], pic), 100, 40, 200, 120);
  /* the circle is round on a picture of any shape: its radius is a part of the height */
  rect(areaRect('bodyZoom', [0.5, 0.5, 0.25], pic), 150, 50, 100, 100);
  const mirrored = pictureRect(BOX, 0, { ...all, across: [-1, 0] });
  rect(areaRect('bodySlim', [0.25, 0.5, 0.5, 0.6], mirrored), 200, 40, 200, 120);
});

test('the lines of the legs: each by itself, both from between them, never past one another or off the picture', () => {
  const pic = pictureRect(BOX, 0, all);
  assert.deepEqual(draggedArea('bodyLegs', [0.5, 0.9], 'top', { x: 50, y: -20 }, pic), [0.4, 0.9]);
  assert.deepEqual(draggedArea('bodyLegs', [0.5, 0.9], 'bottom', { x: 0, y: 40 }, pic), [0.5, 1]);
  assert.deepEqual(draggedArea('bodyLegs', [0.5, 0.9], 'top', { x: 0, y: 500 }, pic), [0.86, 0.9]);
  assert.deepEqual(draggedArea('bodyLegs', [0.5, 0.9], 'move', { x: 0, y: 500 }, pic), [0.6, 1]);
  /* upside down, the line seen above is the lower one */
  const over = pictureRect(BOX, 0, { ...all, down: [0, -1] });
  assert.deepEqual(draggedArea('bodyLegs', [0.5, 0.9], 'top', { x: 0, y: -10 }, over), [0.5, 0.95]);
});

test('the box to slim widens about the body it is on; its top and bottom go by themselves', () => {
  const pic = pictureRect(BOX, 0, all), box = [0.5, 0.5, 0.4, 0.6];
  assert.deepEqual(draggedArea('bodySlim', box, 'right', { x: 20, y: 9 }, pic), [0.5, 0.5, 0.5, 0.6]);
  assert.deepEqual(draggedArea('bodySlim', box, 'left', { x: -20, y: 9 }, pic), [0.5, 0.5, 0.5, 0.6]);
  assert.deepEqual(draggedArea('bodySlim', box, 'top', { x: 9, y: -20 }, pic), [0.5, 0.45, 0.4, 0.7]);
  assert.deepEqual(draggedArea('bodySlim', box, 'bottom', { x: 9, y: -20 }, pic), [0.5, 0.45, 0.4, 0.5]);
  assert.deepEqual(draggedArea('bodySlim', box, 'move', { x: 40, y: -20 }, pic), [0.6, 0.4, 0.4, 0.6]);
  /* on a mirrored picture it goes where the hand does, and out is out */
  const mirrored = pictureRect(BOX, 0, { ...all, across: [-1, 0] });
  assert.deepEqual(draggedArea('bodySlim', box, 'move', { x: 40, y: 0 }, mirrored), [0.4, 0.5, 0.4, 0.6]);
  assert.deepEqual(draggedArea('bodySlim', box, 'right', { x: 20, y: 0 }, mirrored), [0.5, 0.5, 0.5, 0.6]);
});

test('the circle is sized at its sides and stays on the picture', () => {
  const pic = pictureRect(BOX, 0, all);
  assert.deepEqual(draggedArea('bodyZoom', [0.5, 0.3, 0.2], 'right', { x: 20, y: 0 }, pic), [0.5, 0.3, 0.3]);
  assert.deepEqual(draggedArea('bodyZoom', [0.5, 0.3, 0.2], 'left', { x: 20, y: 0 }, pic), [0.5, 0.3, 0.1]);
  assert.deepEqual(draggedArea('bodyZoom', [0.5, 0.3, 0.2], 'left', { x: 400, y: 0 }, pic), [0.5, 0.3, 0.04]);
  assert.deepEqual(draggedArea('bodyZoom', [0.5, 0.3, 0.2], 'move', { x: 400, y: -400 }, pic), [1, 0, 0.2]);
  assert.equal(areaCss([0.5, 0.30004, 0.2]), '0.5 0.3 0.2');
});

test('the frame of the picture in its clip on the stage: where a shape of the picture is drawn', () => {
  const frame = { cx: 500, cy: 300, w: 400, h: 200, r: 0 }, off = { ...all, x: 0.1, w: 0.5 };
  assert.deepEqual(pictureFrame(frame, all), frame);
  assert.deepEqual(pictureFrame(frame, off), { cx: 440, cy: 300, w: 200, h: 200, r: 0 });
  assert.deepEqual(pictureFrame(frame, { ...off, across: [-1, 0] }), { cx: 560, cy: 300, w: 200, h: 200, r: 0 }, 'mirrored, on the other side');
  const turned = pictureFrame({ ...frame, r: 90 }, { ...off, across: [0, 1], down: [-1, 0] });
  close(turned.cx, 500); close(turned.cy, 240); close(turned.w, 200);
  assert.equal(turned.r, 90);
});
