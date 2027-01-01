import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_SIZE, createFirstWindow } from './first-window.mjs';

const least = { width: 980, height: 600 };
function aWindow({ maximized = false, full = false, mac = true, area = { x: 0, y: 25, width: 1512, height: 920 } } = {}) {
  const usual = { x: 40, y: 60, width: 1300, height: 800 };
  const w = {
    now: usual, min: least, may: true, maximized, full, animated: false,
    isDestroyed: () => false, isFullScreen: () => w.full, isMaximized: () => w.maximized,
    getBounds: () => w.now, getNormalBounds: () => usual,
    maximize: () => { w.maximized = true; }, unmaximize: () => { w.maximized = false; },
    setMinimumSize: (width, height) => { w.min = { width, height }; },
    setBounds: (bounds, animated = false) => {
      assert.ok(bounds.width >= w.min.width && bounds.height >= w.min.height, 'the current minimum permits the requested bounds');
      w.now = bounds;
      w.animated = animated;
    },
    setResizable: (may) => { w.may = may; }, setMaximizable: () => {}, setFullScreenable: () => {},
  };
  return { w, usual, first: createFirstWindow({ win: () => w, areaOf: () => area, least, mac }) };
}

test('small in the middle of its screen while someone new is shown round, then as it was', () => {
  for (const [mac, maximized] of [[true, false], [false, false], [false, true]]) {
    const { w, usual, first } = aWindow({ mac, maximized });
    first.set(true);
    assert.deepEqual(w.now, { x: 376, y: 185, ...FIRST_SIZE });
    assert.deepEqual([w.may, w.maximized], [false, false]);
    assert.deepEqual(first.before(), { bounds: usual, maximized }, 'what is kept for the next start');
    const moved = { ...w.now, x: 80, y: 40 };
    w.now = moved;
    first.set(true);
    assert.equal(w.now, moved, 'repeated layout effects leave the guide where it was dragged');
    assert.deepEqual(first.before()?.bounds, usual, 'said twice, it is still the usual one');
    first.set(false);
    assert.deepEqual([w.now, w.min, w.may, w.maximized, first.before()], [usual, least, true, maximized, null]);
    assert.equal(w.animated, false, 'restoration without motion stays immediate');
  }
});

test('a Mac window frames the same full-size page throughout the guide and expansion', () => {
  const { w, usual, first } = aWindow();
  first.set(true);
  assert.deepEqual(first.pageBounds(), { x: -270, y: -100, width: usual.width, height: usual.height });
  w.now = { ...w.now, x: 210, y: 140 };
  const apply = w.setBounds;
  w.setBounds = (bounds, animate) => {
    assert.equal(animate, true);
    for (const frame of [w.now, { x: 110, y: 90, width: 1040, height: 720 }, bounds]) {
      w.now = frame;
      const page = first.pageBounds();
      assert.deepEqual([page.width, page.height], [usual.width, usual.height]);
      assert.equal(page.x + page.width / 2, frame.width / 2);
      assert.equal(page.y + page.height / 2, frame.height / 2);
      assert.deepEqual(first.before().bounds, usual);
    }
    apply(bounds, animate);
  };
  first.set(false, 1, true);
  assert.deepEqual([w.now, first.before(), first.pageBounds()], [usual, null, null]);
});

test('a non-Mac window always uses the direct resize', () => {
  const { w, usual, first } = aWindow({ mac: false });
  first.set(true);
  assert.equal(first.pageBounds(), null);
  first.set(false, 1, true);
  assert.deepEqual([w.now, w.animated, first.pageBounds()], [usual, false, null]);
});

test('a maximized Mac window keeps its size through the guide without a native maximize animation', () => {
  const { w, usual, first } = aWindow({ maximized: true });
  first.set(true);
  assert.deepEqual([w.now, w.maximized, first.before()], [usual, true, null]);
  first.set(false);
  assert.deepEqual([w.now, w.maximized, w.min], [usual, true, least]);
});

test('it goes by the page’s zoom, is left alone over the whole screen, and a usual window is not touched', () => {
  const zoomed = aWindow();
  zoomed.first.set(true, 1.25);
  assert.deepEqual([zoomed.w.now.width, zoomed.w.now.height], [950, 750]);
  const full = aWindow({ full: true });
  full.first.set(true);
  assert.deepEqual([full.w.now, full.first.before()], [full.usual, null]);
  const usual = aWindow();
  usual.first.set(false);
  assert.equal(usual.w.now, usual.usual);
});

test('a zoomed guide fits its display and releases its larger minimum before restoring the window', () => {
  const area = { x: -1440, y: 32, width: 1440, height: 900 };
  const { w, usual, first } = aWindow({ area });
  first.set(true, 2);
  assert.deepEqual(w.now, area);
  assert.equal(first.pageBounds(), null);
  first.set(false, 2, true);
  assert.deepEqual([w.now, w.min, w.animated], [usual, least, false]);
});

test('if the guide closes while fullscreen, restoration waits for the window to leave fullscreen', () => {
  const { w, usual, first } = aWindow();
  first.set(true);
  const small = w.now;
  w.full = true;
  first.set(false);
  assert.equal(w.now, small);
  assert.equal(first.pageBounds(), null);
  w.full = false;
  first.set(false);
  assert.equal(w.now, usual);
});
