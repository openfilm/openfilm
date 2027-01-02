import { test } from 'node:test';
import assert from 'node:assert/strict';
import { macButtonsAt, macInset, windowsInset, windowsButtonsHeight, overlayButtons, MIN_ZOOM_LEVEL, TITLEBAR_HEIGHT } from './titlebar.mjs';

test('at 100% a Mac\'s buttons are where they always were, and the page keeps the room it did', () => {
  assert.deepEqual(macButtonsAt(1), { x: 12, y: 11 });
  assert.equal(macInset(1), 72);
  assert.equal(windowsInset(1), 138);
  assert.equal(windowsButtonsHeight(1), 36);
});

test('zoomed out, a Mac\'s buttons stay inside the top bar, centred in it, and the page keeps room for them in its px', () => {
  /* the zooms the menu's Zoom Out steps through, down to the least it goes to (each 0.5 a level, 1.2× per level) */
  for (let level = -0.5; level >= MIN_ZOOM_LEVEL; level -= 0.5) {
    const zoom = 1.2 ** level;
    const bar = TITLEBAR_HEIGHT * zoom;
    const { x, y } = macButtonsAt(zoom);
    assert.ok(y >= 1 && y + 14 <= bar, `level ${level}: the buttons ${y}–${y + 14} in a bar ${bar.toFixed(1)} tall`);
    assert.ok(Math.abs(bar - 14 - 2 * y) <= 1, `level ${level}: centred`);
    /* the room the page keeps, on screen: past the buttons' right */
    assert.ok(macInset(zoom) * zoom >= x + 60, `level ${level}: the page's room ends after the buttons`);
  }
});

test('zoomed in, the buttons move down and in with the bar, and the page\'s room for them is fewer of its px', () => {
  const zoom = 1.2 ** 2;
  const { x, y } = macButtonsAt(zoom);
  assert.ok(y > 11 && x > 12);
  assert.ok(macInset(zoom) < 72);
  assert.ok(macInset(zoom) * zoom >= x + 60);
  assert.equal(windowsButtonsHeight(zoom), Math.round(36 * zoom));
  assert.ok(windowsInset(zoom) < 138);
});

test('a zoom that is not one is taken as 100%', () => {
  for (const zoom of [0, -1, NaN, Infinity]) assert.deepEqual(macButtonsAt(zoom), { x: 12, y: 11 });
});

test('Windows and Linux draw their own buttons over the top bar; a Mac keeps its traffic lights', () => {
  assert.equal(overlayButtons('win32'), true);
  assert.equal(overlayButtons('linux'), true);
  assert.equal(overlayButtons('darwin'), false);
});
