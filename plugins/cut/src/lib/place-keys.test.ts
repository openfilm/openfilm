import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeCss, type Motion, type Place } from '@openfilm/film/page';
import { keptKeys, maskAll, maskMark, maskSet, numbersOf } from './mask-keys.ts';
import { flipOf, placeDefault, placeIn, placeMotion, placeSeen, withPlaceMotion } from './place-keys.ts';

const F = 1 / 30;
const STYLE = '--of-place: person feather 15; --of-place-2: rect x 20 y 50 w 30 h 40; --of-flip: x';

test('a layer’s keyframes are a mask’s and go back to it, the others untouched', () => {
  const motion: Motion = { opacity: [{ t: 0, v: 1 }], 'color-place-x': [{ t: 0, v: 1 }], 'color-place-x-2': [{ t: 0, v: 20 }, { t: 1, v: 60 }], 'color-exposure-2': [{ t: 0, v: 1 }] };
  assert.deepEqual(placeMotion(motion, 2), { 'mask-x': motion['color-place-x-2'] });
  const next = withPlaceMotion(motion, 2, { 'mask-y': [{ t: 0, v: 5 }] });
  assert.deepEqual(next, { opacity: motion.opacity, 'color-place-x': motion['color-place-x'], 'color-exposure-2': motion['color-exposure-2'], 'color-place-y-2': [{ t: 0, v: 5 }] });
});

test('as it is seen on a picture turned over, changed where the playhead is', () => {
  const place = placeIn(STYLE, 2)!, flip = flipOf(STYLE), its = placeMotion({ 'color-place-x-2': [{ t: 0, v: 20 }, { t: 2, v: 60 }], 'color-place-y-2': [{ t: 0, v: 50 }, { t: 2, v: 50 }] }, 2);
  const now = placeSeen(place, its, 1, flip);
  assert.deepEqual([now.x, now.y, now.w], [60, 50, 30], 'the other way round');
  const next = maskSet(place, its, 1, now, { ...now, x: 90 }, F, { flip })!;
  assert.deepEqual(next.motion['mask-x']!.map((k) => [k.t, k.v]), [[0, 20], [1, 10], [2, 60]]);
  assert.equal(maskSet(place, its, null, now, { ...now, x: 90 }, F, { flip }), null, 'not while the playhead is off the clip');
  /* of several clips, all along */
  assert.deepEqual(maskAll(place, its, (m) => ({ ...m, x: m.x + 5 }), flip)['mask-x']!.map((k) => k.v), [15, 55]);
});

test('people have an edge and nothing else to move', () => {
  const person = placeIn(STYLE, 1)!;
  assert.equal(person.shape, 'person');
  assert.deepEqual((['place', 'size', 'rotate', 'radius', 'feather'] as const).map((part) => numbersOf('person', part)), [[], [], [], [], ['feather']]);
  assert.deepEqual(placeSeen(person, {}, 0, { x: true, y: false }), person, 'wherever they are');
  const c = maskMark(person, {}, null, 1, F);
  assert.deepEqual(c.motion, { 'mask-feather': [{ t: 1, v: 15 }] });
  assert.deepEqual(keptKeys({ 'mask-feather': [{ t: 0, v: 1 }], 'mask-x': [{ t: 0, v: 1 }] }, 'rect', 'person'), { 'mask-feather': [{ t: 0, v: 1 }] });
});

test('what a layer is given to work in: a shape round on the picture, soft; the next one in its place', () => {
  assert.equal(placeDefault(null, null, null), null);
  const round = placeDefault('ellipse', { w: 1920, h: 1080 }, null)!;
  assert.equal(placeCss(round), 'ellipse x 50 y 50 w 28.13 h 50 feather 20');
  const moved: Place = { ...round, x: 20, feather: 5, invert: true };
  assert.equal(placeCss(placeDefault('rect', { w: 1920, h: 1080 }, moved)), 'rect x 20 y 50 w 28.13 h 50 feather 5 invert');
  assert.equal(placeCss(placeDefault('person', null, moved)), 'person feather 10 invert');
  assert.equal(placeCss(placeDefault('ellipse', null, placeDefault('person', null, moved))), 'ellipse x 50 y 50 w 50 h 50 feather 20 invert');
});
