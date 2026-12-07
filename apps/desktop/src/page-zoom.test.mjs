import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowRect } from './page-zoom.mjs';

test('at 100% a place in the page is the same place in the window', () => {
  assert.deepEqual(windowRect({ x: 653, y: 75, width: 1173, height: 953 }, 1), { x: 653, y: 75, width: 1173, height: 953 });
});

test('the page zoomed, its place is that many times further and larger in the window', () => {
  /* the browser's room at 110% (River, 2026-12-04): drawn where the page said, it was over the chat, short of the
     pane's right and bottom */
  const zoom = 1.2 ** 0.5;
  const r = windowRect({ x: 653, y: 75, width: 1173, height: 953 }, zoom);
  assert.deepEqual(r, { x: 715, y: 82, width: 1285, height: 1044 });
  assert.deepEqual(windowRect({ x: 10, y: 10, width: 100, height: 50 }, 0.5), { x: 5, y: 5, width: 50, height: 25 });
});

test('two places side by side in the page stay side by side in the window', () => {
  const zoom = 1.2 ** -1.5;
  const a = windowRect({ x: 0, y: 0, width: 333, height: 20 }, zoom);
  const b = windowRect({ x: 333, y: 0, width: 333, height: 20 }, zoom);
  assert.equal(a.x + a.width, b.x);
});
