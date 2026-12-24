import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMotion, writeMotion, type Mask, type Motion } from '@openfilm/film/page';
import { seenMask } from './flip-look.ts';
import { apart, keptKeys, keyedHere, keysOf, maskAll, maskAt, maskMark, maskMoves, maskSet, numbersOf, seenKeys, stillMask } from './mask-keys.ts';

const RECT: Mask = { shape: 'rect', x: 50, y: 50, w: 40, h: 60, rotate: 0, feather: 5, radius: 0, invert: false };
const F = 1 / 30;
const times = (motion: Motion, prop: keyof Motion) => (motion[prop] ?? []).map((k) => [k.t, k.v]);

test('a mark keys its part where the playhead is, at the value there; pressed on one it takes it away, the last leaving its value', () => {
  let c = maskMark(RECT, {}, 'place', 0, F);
  assert.deepEqual(times(c.motion, 'mask-x'), [[0, 50]]);
  assert.deepEqual(times(c.motion, 'mask-y'), [[0, 50]]);
  assert.ok(keyedHere('rect', c.motion, 'place', 0, F) && !keyedHere('rect', c.motion, 'size', 0, F));
  assert.ok(maskMoves('rect', c.motion));
  /* changed at another moment: a keyframe there */
  const at1 = maskAt(c.mask, c.motion, 1);
  c = maskSet(c.mask, c.motion, 1, at1, { ...at1, x: 80 }, F)!;
  assert.deepEqual(times(c.motion, 'mask-x'), [[0, 50], [1, 80]]);
  assert.deepEqual(times(c.motion, 'mask-y'), [[0, 50], [1, 50]], 'all of where it is, together');
  assert.equal(maskAt(c.mask, c.motion, 0.5).x, 65);
  /* taken away one after the other */
  c = maskMark(c.mask, c.motion, 'place', 1, F);
  assert.deepEqual([times(c.motion, 'mask-x'), times(c.motion, 'mask-y')], [[[0, 50]], [[0, 50]]]);
  c = maskMark(c.mask, c.motion, 'place', 0, F);
  assert.deepEqual(c.motion, {});
  assert.equal(c.mask.x, 50);
});

test('the head keys every part the shape has, those there already kept, and takes them away once all are', () => {
  let c = maskMark({ ...RECT, x: 100 / 3 }, { 'mask-w': [{ t: 1, v: 12 }] }, null, 1, F);
  assert.deepEqual(Object.keys(c.motion).sort(), ['mask-feather', 'mask-radius', 'mask-rotate', 'mask-w', 'mask-x', 'mask-y'], 'its size has one there, as written by hand');
  assert.deepEqual([times(c.motion, 'mask-w'), times(c.motion, 'mask-x')], [[[1, 12]], [[1, 33.333]]]);
  assert.ok(keyedHere('rect', c.motion, null, 1, F));
  c = maskMark(c.mask, c.motion, null, 1, F);
  assert.deepEqual([c.motion, c.mask.w, c.mask.h], [{}, 12, 60]);
});

test('a number that stands still is the mask\'s own; one that moves is not changed with the playhead off its clip', () => {
  const { mask, motion } = maskMark(RECT, {}, 'rotate', 0, F);
  const now = maskAt(mask, motion, 0.5);
  const c = maskSet(mask, motion, 0.5, now, { ...now, feather: 20, invert: true }, F)!;
  assert.deepEqual([c.mask.feather, c.mask.invert, times(c.motion, 'mask-feather')], [20, true, []]);
  assert.equal(maskSet(mask, motion, null, now, { ...now, rotate: 30 }, F), null);
  assert.deepEqual(maskSet(mask, motion, null, now, { ...now, w: 10 }, F)!.mask.w, 10);
});

test('a turn goes the way the hand made it, past half round; typed, it is as typed', () => {
  const motion: Motion = { 'mask-rotate': [{ t: 0, v: 170 }] };
  const now = maskAt(RECT, motion, 1);
  /* the handle says −170: 20° on from 170 */
  assert.deepEqual(times(maskSet(RECT, motion, 1, now, { ...now, rotate: -170 }, F, { near: true })!.motion, 'mask-rotate'), [[0, 170], [1, 190]]);
  assert.deepEqual(times(maskSet(RECT, motion, 1, now, { ...now, rotate: 360 }, F)!.motion, 'mask-rotate'), [[0, 170], [1, 360]]);
});

test('on a picture turned over, what is seen to move right is written the other way', () => {
  const flip = { x: true, y: false };
  const motion: Motion = { 'mask-x': [{ t: 0, v: 30 }] };
  const seen = { ...RECT, x: 70 };
  const c = maskSet(RECT, motion, 1, seen, { ...seen, x: 90 }, F, { flip })!;
  assert.deepEqual(times(c.motion, 'mask-x'), [[0, 30], [1, 10]]);
  assert.equal(c.mask.rotate, 0);
});

test('another shape keeps the keyframes it has a use for, none keeps none', () => {
  const motion: Motion = { translate: [{ t: 0, v: [0, 0] }], 'mask-x': [{ t: 0, v: 1 }], 'mask-h': [{ t: 0, v: 2 }], 'mask-radius': [{ t: 0, v: 3 }], 'mask-rotate': [{ t: 0, v: 4 }] };
  assert.deepEqual(Object.keys(keptKeys(motion, 'rect', 'star')), ['translate', 'mask-x', 'mask-h', 'mask-rotate']);
  assert.deepEqual(Object.keys(keptKeys(motion, 'rect', 'ellipse')), ['translate', 'mask-x', 'mask-h', 'mask-rotate']);
  assert.deepEqual(Object.keys(keptKeys(motion, 'rect', 'mirror')), ['translate', 'mask-x', 'mask-rotate'], 'a band\'s size is not a rectangle\'s');
  assert.deepEqual(Object.keys(keptKeys(motion, 'rect', null)), ['translate']);
  assert.deepEqual([numbersOf('mirror', 'size'), numbersOf('linear', 'size'), numbersOf('ellipse', 'radius')], [['h'], [], []]);
});

test('its keyframes are written and read with the clip\'s others, and left out of the style while it is dragged', () => {
  const motion: Motion = { scale: [{ t: 0, v: 1 }, { t: 2, v: 1.5 }], 'mask-x': [{ t: 0.5, v: 20, ease: 'ease-out' }, { t: 2, v: 80 }], 'mask-feather': [{ t: 0, v: 0 }, { t: 1, v: 12.5 }] };
  const { style, keyframes } = writeMotion({ id: 'intro', style: 'opacity: 0.5; animation: spin 2s cubic-bezier(0.4, 0, 0.6, 1) infinite' }, motion);
  assert.match(keyframes['intro--mask-x']!, /0% \{ --mask-x: 20 \} 25% \{ --mask-x: 20; animation-timing-function: [^}]+\} 100% \{ --mask-x: 80 \}/);
  assert.deepEqual(readMotion({ id: 'intro', style }, Object.fromEntries(Object.entries(keyframes).filter((e): e is [string, string] => e[1] != null))), motion);
  const animation = /animation: (.*)$/.exec(style)![1]!;
  assert.equal(stillMask(animation), 'spin 2s cubic-bezier(0.4, 0, 0.6, 1) infinite, intro--scale 2s linear both');
  assert.equal(stillMask('a--mask-x 1s linear both'), null);
  assert.equal(stillMask(undefined), null);
  assert.equal(keysOf('rect', motion, null).length, 4);
});

test('several clips: what is changed is changed along all of the move', () => {
  const motion: Motion = { translate: [{ t: 0, v: [0, 0] }], 'mask-x': [{ t: 0, v: 20, ease: 'ease-out' }, { t: 2, v: 80 }], 'mask-feather': [{ t: 0, v: 5 }] };
  const by = (d: number) => (m: Mask) => ({ ...m, x: m.x + d });
  assert.deepEqual(maskAll(RECT, motion, by(10), null)['mask-x'], [{ t: 0, v: 30, ease: 'ease-out' }, { t: 2, v: 90 }]);
  assert.deepEqual(times(maskAll(RECT, motion, by(10), { x: true, y: false }), 'mask-x'), [[0, 10], [2, 70]], 'to the right, as it is seen');
  const typed = maskAll(RECT, motion, (m) => ({ ...m, x: 40 }), null);
  assert.deepEqual([times(typed, 'mask-x'), typed['mask-feather'], typed.translate], [[[0, 40], [2, 40]], motion['mask-feather'], motion.translate]);
});

test('a move seen on a picture turned over is that move the other way, and back', () => {
  const motion: Motion = { 'mask-x': [{ t: 0, v: 20 }, { t: 1, v: 70 }], 'mask-y': [{ t: 0, v: 10 }], 'mask-rotate': [{ t: 0, v: 30 }, { t: 1, v: 200 }], 'mask-w': [{ t: 0, v: 40 }] };
  for (const flip of [{ x: true, y: false }, { x: false, y: true }, { x: true, y: true }]) {
    const seen = seenKeys(motion, flip);
    /* at each moment the mask seen is the one still mask seen there */
    for (const t of [0, 0.25, 0.7, 1]) {
      const one = maskAt(RECT, seen, t), two = seenMask(maskAt(RECT, motion, t), flip);
      assert.ok(Math.abs(one.x - two.x) < 1e-6 && Math.abs(one.y - two.y) < 0.01 && one.w === two.w, JSON.stringify([flip, t, one, two]));
      assert.ok(Math.abs(((one.rotate - two.rotate + 540) % 360) - 180) < 0.01, JSON.stringify([flip, t, one.rotate, two.rotate]));
    }
    const back = seenKeys(seen, flip);
    assert.deepEqual([back['mask-x'], back['mask-y'], back['mask-w']], [motion['mask-x'], motion['mask-y'], motion['mask-w']]);
    const [a, b] = back['mask-rotate']!.map((k) => k.v as number);
    assert.equal(b! - a!, 170, 'as far, the same way round');
  }
  assert.equal(seenKeys(motion, null), motion);
  assert.deepEqual(Object.keys(apart({ ...motion, scale: [] }).rest), ['scale']);
});
