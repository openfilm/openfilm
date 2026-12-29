import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLOR_PARTS } from 'openfilm/kernel/color/moving';
import { readMotion, shiftMotion, valueAt, withPreset, writeMotion } from './clip-motion.mjs';
import { betweenTimes, colorMotion, copyLutsOf, entryOf, isPlacePart, movedColor, placedLayers, placesNow } from './color-motion.mjs';
import { COLOR_NUMBERS, MASK_NUMBERS } from './film-doc.mjs';

const near = (/** @type {number[]} */ a, /** @type {number[]} */ b, by = 1e-6) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${a} for ${b}`)); };

test('the parts of a color keyframes may move are those a grade takes, and where a layer works', () => {
  const [places, parts] = [true, false].map((is) => Object.entries(COLOR_NUMBERS).filter(([part]) => isPlacePart(part) === is));
  assert.deepEqual(parts.map(String).sort(), Object.entries(COLOR_PARTS).map(String).sort());
  assert.deepEqual(places, MASK_NUMBERS.map((n) => [`place-${n}`, 1]));
});

test('a color\'s keyframes are written and read as a clip\'s others are, each part by itself', () => {
  const motion = /** @type {import('./clip-motion.mjs').Motion} */ ({
    'color-exposure': [{ t: 0, v: -0.5 }, { t: 2, v: 1.25, ease: 'ease-out' }], 'color-red-hue': [{ t: 1, v: 20 }],
    'color-lift': [{ t: 0, v: [1, 1, 1, 1] }, { t: 1, v: [1.1, 1, 0.9, 1] }], 'color-curve': [{ t: 0, v: [0, 0, 1, 1] }, { t: 2, v: [0, 0.1, 1, 0.9] }], 'of-grain': [{ t: 0, v: 0 }, { t: 2, v: 0.5 }],
  });
  const { style, keyframes } = writeMotion({ id: 'a', style: '--of-lut: url(looks/shot-a.ctf)' }, motion);
  assert.equal(keyframes['a--color-exposure'], '0% { --color-exposure: -0.5 } 100% { --color-exposure: 1.25; animation-timing-function: cubic-bezier(0, 0, 0.58, 1) }');
  assert.equal(keyframes['a--color-curve'], '0% { --color-curve: 0 0 1 1 } 100% { --color-curve: 0 0.1 1 0.9 }');
  assert.match(style, /^--of-lut: url\(looks\/shot-a\.ctf\); animation: /);
  const said = /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(keyframes).filter(([, v]) => v)));
  assert.deepEqual(readMotion({ id: 'a', style }, said), motion);
  /* one taken away again: said so; those it never had are not */
  const less = writeMotion({ id: 'a', style }, { 'color-lift': motion['color-lift'] });
  assert.equal(less.keyframes['a--color-exposure'], null);
  assert.ok(!('a--color-contrast' in less.keyframes));
  /* a list between two keyframes, each of its numbers; cut at a second, the part after it begins with what it was then */
  near(/** @type {number[]} */ (valueAt('color-lift', motion['color-lift'], 0.5)), [1.05, 1, 0.95, 1]);
  near(/** @type {number[]} */ (shiftMotion(motion, -0.5)['color-lift']?.[0].v), [1.05, 1, 0.95, 1]);
  assert.equal(valueAt('color-exposure', undefined, 1), 0);
  /* a preset goes before them, so what is keyed shows */
  assert.match(withPreset(less.style, 'in', { name: 'motion-in-fade', body: '', secs: 0.5, ease: 'ease' }), /animation: motion-in-fade .*, a--color-lift /);
});

test('what of a grade a video\'s copy is made with when its color moves', () => {
  const keyframes = { 'a--color-exposure': '0% { --color-exposure: 0 } 100% { --color-exposure: 1 }', move: 'from { scale: 1 } to { scale: 2 }' };
  const chain = '--of-lut: url(looks/in-sony-slog3.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)';
  const still = { id: 'a', src: 'a.mp4', style: `${chain}; animation: move 2s both` }, moving = { ...still, style: `${chain}; animation: move 2s both, a--color-exposure 2s linear both` };
  assert.deepEqual([movedColor(still, keyframes), movedColor(moving, keyframes), movedColor(moving, {}), movedColor({}, keyframes)], [[], ['exposure'], [], []]);
  assert.equal(copyLutsOf(still, keyframes).length, 3);
  assert.deepEqual(copyLutsOf(moving, keyframes), ['looks/in-sony-slog3.ctf', 'looks/out-rec709.ctf']);
  assert.deepEqual(copyLutsOf({ ...moving, style: moving.style.replace('in-sony-slog3', 'in-rec709') }, keyframes), []);
  assert.deepEqual(copyLutsOf({ ...moving, src: 'a.jpg' }, keyframes), [], 'a still has no copy');
});

test('an animation is read as CSS reads it', () => {
  assert.deepEqual(entryOf('fade2s 1.5s cubic-bezier(0.1, 0, 1, 1) 250ms 3 alternate both', 4), { name: 'fade2s', duration: 1.5, delay: 0.25, ease: 'cubic-bezier(0.1, 0, 1, 1)', count: 3, back: 'alternate', before: true, after: true });
  assert.equal(entryOf('out .6s ease-in calc(var(--clip-length) - .6s) both', 4)?.delay, 3.4);
  assert.equal(entryOf('none', 4), null);
  assert.equal(entryOf('still 0s both', 4), null);
});

test('the color at each moment, and the moments a table is worked out at', () => {
  const at = (/** @type {string} */ animation, /** @type {Record<string, string>} */ keyframes, length = 4) => {
    const m = colorMotion({ style: `animation: ${animation}` }, keyframes, length);
    assert.ok(m);
    return m;
  };
  const up = { up: '0% { --color-exposure: 0 } 100% { --color-exposure: 2 }' };
  const plain = at('up 2s linear both', up);
  near([0, 0.5, 2, 3].map((t) => plain.at(t).exposure[0]), [0, 0.5, 2, 2]);
  assert.deepEqual([plain.times[0], plain.times.at(-1), plain.times.includes(2)], [0, 4, true]);
  /* fine enough: no step between two tables is a third of a stop */
  for (let i = 1; i < plain.times.length; i++) assert.ok(Math.abs(plain.at(plain.times[i]).exposure[0] - plain.at(plain.times[i - 1]).exposure[0]) <= 0.4);
  assert.ok(plain.times.length <= 10);
  /* before it begins and after it ends it says nothing where it does not fill */
  const late = at('up 1s linear 1s', up);
  assert.deepEqual([late.at(0.5), late.at(2.5)], [{}, {}]);
  near(late.at(1.5).exposure, [1]);
  /* its times said again after it, as a clip's whole file drawn for another editor has them */
  const slower = at('up 2s linear both; animation-duration: 4s; animation-delay: 1s', up, 6);
  near([1, 3, 5].map((t) => slower.at(t).exposure[0]), [0, 1, 2]);
  /* there and back, over and over */
  const swing = at('up 1s linear infinite alternate both', up, 3);
  near([0.25, 1.25, 2.25].map((t) => swing.at(t).exposure[0]), [0.5, 1.5, 0.5]);
  assert.ok([1, 2].every((t) => swing.times.includes(t)));
  /* each keyframe's own easing, held ones, and the later of two animations of one part */
  const hold = at('step 2s linear both', { step: '0% { --color-tint: 0; animation-timing-function: steps(1, end) } 50% { --color-tint: 40; animation-timing-function: ease-in } 100% { --color-tint: 80 }' });
  near([hold.at(0.9).tint[0], hold.at(1).tint[0]], [0, 40]);
  assert.ok(hold.at(1.5).tint[0] < 60);
  const two = at('up 2s linear both, over 2s linear both', { ...up, over: 'from { --color-exposure: -1; --color-contrast: 0 } to { --color-exposure: -1; --color-contrast: 50 }' });
  near([...two.at(1).exposure, ...two.at(1).contrast], [-1, 25]);
  assert.deepEqual(two.parts.sort(), ['contrast', 'exposure']);
  /* a curve with a point more goes over to it half way */
  const curve = at('c 2s linear both', { c: '0% { --color-curve: 0 0 1 1 } 100% { --color-curve: 0 0 .5 .7 1 1 }' });
  assert.deepEqual([curve.at(0.9).curve.length, curve.at(1.1).curve.length], [4, 6]);
  assert.equal(colorMotion({ style: 'animation: up 2s both' }, { up: 'from { scale: 1 } to { scale: 2 }' }, 4), null);
  assert.ok(at('c 0.05s linear infinite both', { c: 'from { --color-exposure: -4 } to { --color-exposure: 4 }' }, 600).times.length <= 500, 'a mad one stays within bounds');
});

test('where a moment is between two tables', () => {
  assert.deepEqual(betweenTimes([0, 1, 3], -1), [0, 0, 0]);
  assert.deepEqual(betweenTimes([0, 1, 3], 2), [1, 2, 0.5]);
  assert.deepEqual(betweenTimes([0, 1, 3], 1), [1, 2, 0]);
  assert.deepEqual(betweenTimes([0, 1, 3], 9), [2, 2, 0]);
});

test('a layer over the first moves by its own names, and where it works in no table', () => {
  const luts = ['in-rec709', 'shot-a', 'shot-a~2', 'out-rec709'].map((n) => `looks/${n}.ctf`), chain = `--of-lut: ${luts.map((l) => `url(${l})`).join(' ')}`;
  const style = `${chain}; --of-place-2: rect x 20 y 50 w 30 h 30; --of-place-3: person`;
  assert.deepEqual([...placedLayers({ id: 'a', style, src: 'a.mp4' })].map(([n, p]) => [n, p.shape]), [[2, 'rect']], 'only a layer that is in the grade');
  const w = writeMotion({ id: 'a', style }, { 'color-exposure-2': [{ t: 0, v: 0 }, { t: 2, v: 1, ease: 'linear' }], 'color-place-x-2': [{ t: 0, v: 20 }, { t: 2, v: 80, ease: 'linear' }] });
  const clip = { id: 'a', style: w.style, src: 'a.mp4' }, keyframes = /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(w.keyframes).filter(([, v]) => v)));
  assert.deepEqual(movedColor(clip, keyframes).sort(), ['exposure-2', 'place-x-2']);
  const m = /** @type {import('./color-motion.mjs').ColorMotion} */ (colorMotion(clip, keyframes, 2));
  assert.deepEqual(m.parts, ['exposure-2'], 'a table is made for the color alone');
  near([.../** @type {readonly number[]} */ (m.at(1)['exposure-2'])], [0.5]);
  const now = placesNow(placedLayers(clip), m, 1).get(2);
  near([now?.x ?? 0, now?.w ?? 0], [50, 30]);
  /* the copy a host makes has nothing of it: what works in a part of the picture is drawn */
  assert.deepEqual(copyLutsOf(clip, keyframes), []);
  assert.deepEqual([copyLutsOf({ ...clip, style }, null), copyLutsOf({ ...clip, style: chain }, null)], [[], luts]);
});
