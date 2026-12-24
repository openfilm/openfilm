import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskDefault, type Mask } from '@openfilm/film/page';
import {
  draggedMask, drawnPen, featherPx, fittedPen, fromLocal, handlePivot, lineInBox, maskFrame, maskHandles, nearestOnLine, penPoints, roundedPoint, toLocal,
  withPenPoints, withPointOn, withoutPoint,
} from './stage-mask.ts';

const BOX = { w: 400, h: 200 };
const NO = { shift: false, alt: false };
const ellipse: Mask = { ...maskDefault('ellipse', BOX), x: 50, y: 50, w: 20, h: 40, feather: 10 };
const close = (a: number, b: number, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('the box turned on the stage: a point there and in the box', () => {
  const frame = { cx: 300, cy: 200, w: 400, h: 200, r: 90 };
  const p = toLocal(frame, { x: 300, y: 0 });
  close(p.x, 0);
  close(p.y, 100);
  const back = fromLocal(frame, p);
  close(back.x, 300);
  close(back.y, 0);
});

test('a line across the box, clipped to it', () => {
  assert.deepEqual(lineInBox({ x: 100, y: 50 }, { x: 1, y: 0 }, 400, 200), [{ x: 0, y: 50 }, { x: 400, y: 50 }]);
  const diag = lineInBox({ x: 200, y: 100 }, { x: Math.SQRT1_2, y: Math.SQRT1_2 }, 400, 200)!;
  close(diag[0].x, 100); close(diag[0].y, 0); close(diag[1].x, 300); close(diag[1].y, 200);
  assert.equal(lineInBox({ x: 100, y: 300 }, { x: 1, y: 0 }, 400, 200), null);
});

test('the handles: corners and edges on the shape, the knobs off it', () => {
  const h = maskHandles(ellipse, BOX);
  assert.equal(h.resize.length, 8);
  const se = h.resize.find((r) => r.id === 'se')!.at;
  close(se.x, 240); close(se.y, 140);
  close(h.turn!.y, 60 - 22);
  /* below the shape, beyond half its feather */
  close(h.feather!.at.y, 100 + 40 + 16 + featherPx(ellipse, BOX) / 2);
  const star = maskHandles({ ...maskDefault('star', BOX), x: 50, y: 50, w: 20, h: 40 }, BOX);
  assert.ok(star.turn && star.feather, 'a star turns, and is feathered');
  const mirror = maskHandles({ ...maskDefault('mirror', BOX), x: 50, y: 50, h: 30, rotate: 0 }, BOX);
  assert.deepEqual(mirror.resize.map((r) => r.id), ['n', 's']);
  close(mirror.resize[0]!.at.y, 100 - 30);
  const linear = maskHandles({ ...maskDefault('linear', BOX), x: 50, y: 50, rotate: 0 }, BOX);
  assert.equal(linear.resize.length, 0);
  close(linear.turn!.x, 248);
  assert.deepEqual(linear.feather!.out.y < 0, true, 'pulled towards where it fades (up, unturned)');
});

test('dragging inside moves it, in % of the box', () => {
  const m = draggedMask(ellipse, { kind: 'move' }, BOX, { x: 200, y: 100 }, { x: 240, y: 80 }, NO);
  assert.deepEqual([m.x, m.y, m.w, m.h], [60, 40, 20, 40]);
});

test('a corner resizes about the center; Alt holds the far corner; Shift keeps the proportions', () => {
  const se = handlePivot('se');
  const m = draggedMask(ellipse, { kind: 'resize', handle: se }, BOX, { x: 240, y: 140 }, { x: 260, y: 150 }, NO);
  assert.deepEqual([m.x, m.y, m.w, m.h], [50, 50, 30, 50]);
  const held = draggedMask(ellipse, { kind: 'resize', handle: se }, BOX, { x: 240, y: 140 }, { x: 260, y: 150 }, { shift: false, alt: true });
  assert.deepEqual([held.x, held.y, held.w, held.h], [52.5, 52.5, 25, 45]);
  const even = draggedMask(ellipse, { kind: 'resize', handle: se }, BOX, { x: 240, y: 140 }, { x: 280, y: 140 }, { shift: true, alt: false });
  close(even.w / even.h, ellipse.w / ellipse.h, 0.01);
});

test('a turned rect resizes along its own axes', () => {
  const rect: Mask = { ...maskDefault('rect', BOX), x: 50, y: 50, w: 20, h: 40, rotate: 90 };
  /* turned a quarter, its east edge points down the box */
  const m = draggedMask(rect, { kind: 'resize', handle: handlePivot('e') }, BOX, { x: 200, y: 140 }, { x: 200, y: 150 }, NO);
  close((m.w / 100) * BOX.w, 80 + 20);
  close(m.h, 40);
});

test('the knob turns it about its center (Shift: 15° steps)', () => {
  const rect: Mask = { ...maskDefault('rect', BOX), x: 50, y: 50, w: 20, h: 40, rotate: 0 };
  const m = draggedMask(rect, { kind: 'turn' }, BOX, { x: 200, y: 20 }, { x: 280, y: 100 }, NO);
  close(m.rotate, 90);
  const s = draggedMask(rect, { kind: 'turn' }, BOX, { x: 200, y: 20 }, { x: 220, y: 20 }, { shift: true, alt: false });
  assert.equal(s.rotate, 15);
});

test('pulled outward, the feather knob softens it, and follows the hand', () => {
  const m = draggedMask(ellipse, { kind: 'feather' }, BOX, { x: 200, y: 166 }, { x: 200, y: 176 }, NO);
  close(featherPx(m, BOX), featherPx(ellipse, BOX) + 20);
  const knob0 = maskHandles(ellipse, BOX).feather!.at;
  const knob1 = maskHandles(m, BOX).feather!.at;
  close(knob1.y - knob0.y, 10);
  const none = draggedMask(ellipse, { kind: 'feather' }, BOX, { x: 200, y: 166 }, { x: 200, y: 0 }, NO);
  assert.equal(none.feather, 0, 'never below none');
});

test('a mirror band widens from its edges', () => {
  const band: Mask = { ...maskDefault('mirror', BOX), x: 50, y: 50, h: 30, rotate: 0 };
  assert.equal(maskFrame(band, BOX).h, 60);
  const m = draggedMask(band, { kind: 'resize', handle: handlePivot('s') }, BOX, { x: 200, y: 130 }, { x: 200, y: 140 }, NO);
  assert.equal(m.h, 40);
  assert.deepEqual([m.x, m.y], [50, 50]);
});

/* ── a shape drawn by hand ── */

const corner = (x: number, y: number) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 });
/** Where its points are in the box, however it is placed, sized and turned. */
const inBox = (m: Mask) => {
  const f = maskFrame(m, BOX), a = (f.r * Math.PI) / 180;
  return penPoints(m, BOX).map((p) => [f.cx + p.x * Math.cos(a) - p.y * Math.sin(a), f.cy + p.x * Math.sin(a) + p.y * Math.cos(a)] as const);
};
const same = (a: readonly (readonly [number, number])[], b: readonly (readonly [number, number])[], tol = 0.1) => {
  assert.equal(a.length, b.length);
  a.forEach((p, i) => { close(p[0], b[i]![0], tol); close(p[1], b[i]![1], tol); });
};

test('drawn on the box: as wide and high as its line, its points where they were put, what the last mask had kept', () => {
  const m = drawnPen([corner(0.25, 0.2), corner(0.75, 0.2), corner(0.5, 0.8)], BOX, { ...ellipse, invert: true });
  assert.deepEqual([m.shape, m.x, m.y, m.w, m.h, m.rotate, m.feather, m.invert], ['pen', 50, 50, 50, 60, 0, 10, true]);
  assert.equal(m.path, 'M-1 -1L1 -1L0 1Z');
  same(inBox(m), [[100, 40], [300, 40], [200, 160]]);
  /* a bend reaches further than its points */
  const bent = drawnPen([{ ...corner(0.25, 0.5), ox: 0, oy: -0.4 }, { ...corner(0.75, 0.5), ix: 0, iy: -0.4 }, corner(0.5, 0.9)], BOX);
  close(bent.y - bent.h / 2, 20, 0.05);
});

test('its corner squares are off the line, and it has no edge squares', () => {
  const h = maskHandles(drawnPen([corner(0.25, 0.2), corner(0.75, 0.2), corner(0.5, 0.8)], BOX), BOX);
  assert.deepEqual(h.resize.map((r) => r.id), ['nw', 'ne', 'se', 'sw']);
  close(h.resize[0]!.at.x, 88); close(h.resize[0]!.at.y, 28);
  assert.ok(h.turn && h.feather);
});

test('a point dragged moves alone, of a turned shape too; fitted again, all is drawn where it was', () => {
  const m = { ...drawnPen([corner(0.25, 0.2), corner(0.75, 0.2), corner(0.5, 0.8)], BOX), rotate: 30 };
  const before = inBox(m);
  const next = draggedMask(m, { kind: 'point', i: 2 }, BOX, { x: 0, y: 0 }, { x: 30, y: 25 }, NO);
  same(inBox(next), [before[0]!, before[1]!, [before[2]![0] + 30, before[2]![1] + 25]]);
  assert.deepEqual([next.x, next.y, next.w, next.h], [m.x, m.y, m.w, m.h], 'its numbers are its place yet');
  const fit = fittedPen(next, BOX);
  assert.notEqual(fit.h, next.h);
  same(inBox(fit), inBox(next));
  assert.equal(fittedPen(fit, BOX), fit, 'and that is that');
  /* Shift: level or upright */
  const level = draggedMask({ ...m, rotate: 0 }, { kind: 'point', i: 2 }, BOX, { x: 0, y: 0 }, { x: 30, y: 25 }, { shift: true, alt: false });
  same(inBox(level), [[100, 40], [300, 40], [230, 160]]);
});

test('a point on the line runs as the line did; taken off again; a corner made round and back', () => {
  const m = drawnPen([{ ...corner(0.25, 0.5), ox: 0, oy: -0.4 }, { ...corner(0.75, 0.5), ix: 0, iy: -0.4 }, corner(0.5, 0.9)], BOX);
  const points = penPoints(m, BOX), on = nearestOnLine(points, { x: 0, y: -200 });
  assert.equal(on.side, 0);
  close(on.t, 0.5, 0.01);
  const more = withPointOn(points, on.side, on.t);
  assert.equal(more.length, 4);
  /* the line as a whole reaches as far, and passes where it passed */
  const fit = fittedPen(withPenPoints(m, BOX, more), BOX);
  close(fit.w, m.w, 0.05); close(fit.h, m.h, 0.05); close(fit.y, m.y, 0.05);
  for (const t of [0.1, 0.35, 0.8]) assert.ok(nearestOnLine(more, nearestOnLine(points, { x: -90 + 180 * t, y: -100 }).at).off < 0.05);
  assert.equal(withoutPoint(more, 1)!.length, 3);
  assert.equal(withoutPoint(points, 1), null, 'three points stay');
  const round = roundedPoint(points, 2);
  assert.ok(round[2]!.ix > 0 && round[2]!.ox < 0 && Math.abs(round[2]!.iy) < 0.01, 'the line runs through it from its one neighbour to the other');
  assert.deepEqual(roundedPoint(round, 2)[2], { ...points[2], ix: 0, iy: 0, ox: 0, oy: 0 });
});

test('a bar turned at one end turns at the other; Alt bends one side alone', () => {
  const m = drawnPen([corner(0.2, 0.2), corner(0.8, 0.2), { ...corner(0.5, 0.8), ix: 0.1, iy: 0, ox: -0.2, oy: 0 }], BOX);
  const p = penPoints(m, BOX)[2]!;
  const by = (alt: boolean) => penPoints(draggedMask(m, { kind: 'way', i: 2, side: 'in' }, BOX, { x: 0, y: 0 }, { x: -p.ix, y: 40 }, { shift: false, alt }), BOX)[2]!;
  const both = by(false);
  close(both.ix, 0, 0.1); close(both.iy, 40, 0.1); close(both.ox, 0, 0.1); close(both.oy, -80, 0.2);
  const one = by(true);
  close(one.iy, 40, 0.1); close(one.ox, -80, 0.1); close(one.oy, 0, 0.1);
});
