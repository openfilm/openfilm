import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustOf, colorIn, elementsOf, evalCurve, fitCurve, hslOf, primaryWheelsOf, withAdjust, withCurves, withHsl, withPrimaryWheels, withWheels, type Points } from 'openfilm/color';
import { readMotion, writeMotion, type Motion } from '@openfilm/film/page';
import { atLayer, colorProp, colorPropsOf, editLayer, editLayerAll, editNumber, keyedAt, keysOf, layerAt, markColor, movesOf, numbersAt, relayered, stillColor, withColorKeysOf, withoutKeysOf, type OwnColor } from './color-keys.ts';

const F = 1 / 30;
const LAYER = withCurves(withAdjust(null, { exposure: 0.5, contrast: 20 }), { red: [[0, 0], [0.5, 0.6], [1, 1]] });
const OWN: OwnColor = { text: LAYER, finish: { 'of-grain': 0.3 }, filter: 60, lut: 100 };
const at = (motion: Motion, prop: keyof Motion) => (motion[prop] ?? []).map((k) => [k.t, k.v]);
const pairsOf = (v: readonly number[]) => Array.from({ length: v.length / 2 }, (_, i) => [v[2 * i]!, v[2 * i + 1]!] as [number, number]);
const ops = (text: string | null) => (text ? elementsOf(text).map((e) => text.slice(e.from, e.to).replace(/\s+/g, ' ')) : []);

test('a mark keys what its row says where the playhead is; pressed on a keyframe it takes that away, the last leaving its value', () => {
  let m = markColor(OWN, {}, ['color-exposure'], 1, F, 'a');
  assert.deepEqual([at(m.motion, 'color-exposure'), m.layer, m.finish], [[[1, 0.5]], undefined, undefined]);
  m = markColor(OWN, { 'color-exposure': [{ t: 0, v: 0 }, { t: 2, v: 1 }] }, ['color-exposure'], 1, F, 'a');
  assert.deepEqual(at(m.motion, 'color-exposure'), [[0, 0], [1, 0.5], [2, 1]], 'one put into a move leaves the color where it was');
  m = markColor(OWN, m.motion, ['color-exposure'], 1 + F / 4, F, 'a');
  assert.deepEqual([at(m.motion, 'color-exposure'), m.layer], [[[0, 0], [2, 1]], undefined]);
  m = markColor(OWN, { 'color-exposure': [{ t: 2, v: 1.25 }] }, ['color-exposure'], 2, F, 'a');
  assert.deepEqual([m.motion, adjustOf(m.layer!).exposure, adjustOf(m.layer!).contrast], [{}, 1.25, 20]);
  /* a head's: those there already stay, each of the others joins them; pressed again all of them go */
  const head = ['of-grain', 'color-fade'] as const;
  m = markColor(OWN, { 'color-fade': [{ t: 1, v: 40 }] }, head, 1, F, 'a');
  assert.deepEqual([at(m.motion, 'color-fade'), at(m.motion, 'of-grain'), keyedAt(m.motion, head, 1, F)], [[[1, 40]], [[1, 0.3]], true]);
  m = markColor(OWN, m.motion, head, 1, F, 'a');
  assert.deepEqual([m.motion, m.finish, adjustOf(m.layer!).fade], [{}, { 'of-grain': 0.3 }, 40]);
  /* a wheel is its color and its line; a curve its points; a color its slider */
  m = markColor({ ...OWN, text: withPrimaryWheels(null, { lift: { r: 1.1, g: 1, b: 0.9, m: 1.05 } }) }, {}, ['color-lift'], 0, F, 'a');
  assert.deepEqual(at(m.motion, 'color-lift'), [[0, [1.1, 1, 0.9, 1.05]]]);
  assert.deepEqual(at(markColor(OWN, {}, ['color-curve-red'], 0, F, 'a').motion, 'color-curve-red'), [[0, [0, 0, 0.5, 0.6, 1, 1]]]);
  assert.deepEqual(at(markColor({ ...OWN, text: withHsl(null, { red: { hue: 30 } }) }, {}, ['color-red-hue'], 0, F, 'a').motion, 'color-red-hue'), [[0, 30]]);
  /* how strong a filter is: of the whole of it, so its file is the full one while it moves, and its own again after */
  m = markColor(OWN, {}, ['color-filter'], 0, F, 'a');
  assert.deepEqual([at(m.motion, 'color-filter'), m.filter], [[[0, 60]], 100]);
  m = markColor({ ...OWN, filter: 100 }, { 'color-filter': [{ t: 0, v: 35.4 }] }, ['color-filter'], 0, F, 'a');
  assert.deepEqual([m.motion, m.filter], [{}, 35]);
});

test('what moves is changed where the playhead is, as a keyframe; the rest in the file', () => {
  const motion: Motion = { 'color-exposure': [{ t: 0, v: 0, ease: 'ease-in' }, { t: 2, v: 1 }] };
  assert.ok(Math.abs(adjustOf(layerAt(LAYER, motion, 1, 'a')).exposure - numbersAt(motion, 'color-exposure', 1)![0]!) < 0.006);
  assert.ok(numbersAt(motion, 'color-exposure', 1)![0]! < 0.4, 'as its keyframe eases');
  assert.equal(layerAt(LAYER, {}, 1, 'a'), LAYER);
  /* one that does not: the file, as it was but for that, and what moves as the file said */
  let e = editLayer(LAYER, motion, 1, F, { edit: (old) => withAdjust(old, { contrast: -10 }) }, 'a')!;
  assert.equal(e.motion, motion);
  assert.deepEqual([adjustOf(e.layer).contrast, adjustOf(e.layer).exposure], [-10, 0.5]);
  /* one that does: a keyframe there, the file not written at all */
  e = editLayer(LAYER, motion, 1, F, { edit: (old) => withAdjust(old, { exposure: -0.75 }) }, 'a')!;
  assert.deepEqual(at(e.motion, 'color-exposure'), [[0, 0], [1, -0.75], [2, 1]]);
  assert.equal(e.motion['color-exposure']![0]!.ease, 'ease-in');
  assert.equal(e.layer, LAYER);
  /* both in one change (a wheel's puck and its line) */
  e = editLayer(LAYER, { 'color-shadows': [{ t: 0, v: 10 }] }, 0, F, { edit: (old) => withWheels(old, { shadows: { r: 1.2, g: 1, b: 1, m: 1.3 } }) }, 'a')!;
  assert.deepEqual([colorIn(e.layer, 'wheel-shadows'), colorIn(e.layer, 'shadows')], [[1.2, 1, 1], [0]]);
  assert.ok((e.motion['color-shadows']![0]!.v as number) > 10);
  /* the playhead off the clip: what moves cannot be changed, the rest can */
  assert.equal(editLayer(LAYER, motion, null, F, { edit: (old) => withAdjust(old, { exposure: 1 }) }, 'a'), null);
  assert.equal(adjustOf(editLayer(LAYER, motion, null, F, { edit: (old) => withAdjust(old, { contrast: 5 }) }, 'a')!.layer).contrast, 5);
  /* a clip with no layer of its own, only keyframes: nothing is written for it */
  const bare = editLayer(null, motion, 0, F, { edit: (old) => withAdjust(old, { exposure: 0.4 }) }, 'a')!;
  assert.deepEqual([at(bare.motion, 'color-exposure')[0], elementsOf(bare.layer).length], [[0, 0.4], 0]);
});

test('a point more on one of a curve\'s keyframes is one more on all of them, where each has it; one fewer, one fewer', () => {
  const curve = (points: Points) => ({ edit: (old: string | null) => withCurves(old, { master: points }), said: { curve: points.flat() } });
  const points = (motion: Motion, k: number) => pairsOf(motion['color-curve']![k]!.v as unknown as number[]);
  const motion: Motion = { 'color-curve': [{ t: 0, v: [0, 0, 1, 1] }, { t: 2, v: [0, 0.2, 1, 0.8] }] };
  const with1 = editLayer(null, motion, 0, F, curve([[0, 0], [0.5, 0.7], [1, 1]]), 'a')!.motion;
  assert.deepEqual(points(with1, 0), [[0, 0], [0.5, 0.7], [1, 1]]);
  const other = points(with1, 1);
  assert.deepEqual([other[0], other[1]![0], other[2]], [[0, 0.2], 0.5, [1, 0.8]]);
  const own = fitCurve({ points: [[0, Math.fround(0.2)], [1, Math.fround(0.8)]], slopes: [0, 0] }, 'rgb');
  assert.ok(Math.abs(other[1]![1] - evalCurve(own, 0.5, 0.5)) < 1e-3, 'on its own curve');
  /* another before it on the second, then the first of the two taken away */
  // The second curve starts at y=0.2. Never write a descending RGB segment to a CTF.
  assert.throws(() => editLayer(null, with1, 2, F, curve([other[0]!, [0.25, 0.1], ...other.slice(1)]), 'a'), /y coordinate less/);
  const with2 = editLayer(null, with1, 2, F, curve([other[0]!, [0.25, 0.3], ...other.slice(1)]), 'a')!.motion;
  assert.deepEqual(points(with2, 1)[1], [0.25, 0.3]);
  assert.deepEqual([0, 1].map((k) => points(with2, k).map(([x]) => x)), [[0, 0.25, 0.5, 1], [0, 0.25, 0.5, 1]]);
  const less = editLayer(null, with2, 0, F, curve(points(with2, 0).filter((_, i) => i !== 2)), 'a')!.motion;
  assert.deepEqual([0, 1].map((k) => points(less, k).map(([x]) => x)), [[0, 0.25, 1], [0, 0.25, 1]]);
  /* one that is straight just there has its points all the same, as many as the others */
  const straight = editLayer(null, with1, 0, F, curve([[0, 0], [0.5, 0.5], [1, 1]]), 'a')!.motion;
  assert.deepEqual(straight['color-curve']!.map((k) => (k.v as unknown as number[]).length), [6, 6]);
  assert.deepEqual(numbersAt(straight, 'color-curve', 0), [0, 0, 0.5, 0.5, 1, 1]);
  const straight4 = editLayer(null, with2, 0, F, curve([[0, 0], [0.25, 0.25], [0.5, 0.5], [1, 1]]), 'a')!.motion;
  assert.deepEqual(points(straight4, 0), [[0, 0], [0.25, 0.25], [0.5, 0.5], [1, 1]]);
});

test('several clips: a change is for all of each one\'s move, and for the file of one that does not', () => {
  const motion: Motion = { 'color-exposure': [{ t: 0, v: 0 }, { t: 2, v: 1, ease: 'ease-out' }] };
  const brighter = (old: string | null) => withAdjust(old, { exposure: adjustOf(old).exposure + 0.25, contrast: 7 });
  const e = editLayerAll(LAYER, motion, { edit: brighter }, 'a');
  assert.deepEqual(e.motion['color-exposure'], [{ t: 0, v: 0.25 }, { t: 2, v: 1.25, ease: 'ease-out' }]);
  assert.deepEqual([adjustOf(e.layer).exposure, adjustOf(e.layer).contrast], [0.5, 7]);
  assert.equal(adjustOf(editLayerAll(LAYER, {}, { edit: brighter }, 'a').layer).exposure, 0.75);
  assert.deepEqual(at(editNumber({ 'of-grain': [{ t: 0, v: 0.1 }, { t: 1, v: 0.2 }] }, 'of-grain', 'all', F, (v) => v + 0.5)!, 'of-grain'), [[0, 0.6], [1, 0.7]]);
  assert.deepEqual(at(editNumber({ 'of-grain': [{ t: 0, v: 0 }, { t: 1, v: 1 }] }, 'of-grain', 0.5, F, () => 0.9)!, 'of-grain'), [[0, 0], [0.5, 0.9], [1, 1]]);
  assert.equal(editNumber({ 'of-grain': [{ t: 0, v: 0.1 }] }, 'of-grain', null, F, (v) => v), null);
});

test('a color\'s keyframes by themselves: taken away, or another\'s in their place, a clip\'s others left', () => {
  const motion: Motion = { opacity: [{ t: 0, v: 1 }], 'mask-x': [{ t: 0, v: 5 }], 'color-tint': [{ t: 0, v: 5 }], 'color-lut': [{ t: 1, v: 5 }], 'of-grain': [{ t: 0.5, v: 0.5 }] };
  assert.deepEqual(colorPropsOf(motion), ['color-tint', 'color-lut', 'of-grain']);
  assert.deepEqual(Object.keys(withoutKeysOf(motion, ['color-tint', 'of-grain'])), ['opacity', 'mask-x', 'color-lut']);
  assert.equal(withoutKeysOf(motion, ['color-fade']), motion);
  assert.deepEqual(withColorKeysOf(motion, { scale: [{ t: 0, v: 2 }], 'color-fade': [{ t: 3, v: 9 }] }), { opacity: motion.opacity, 'mask-x': motion['mask-x'], 'color-fade': [{ t: 3, v: 9 }] });
  assert.deepEqual([keysOf(motion, ['color-lut', 'of-grain']).map((k) => k.t), movesOf(motion, ['color-lut']), movesOf(motion, ['color-gain'])], [[0.5, 1], true, false]);
  assert.equal(colorProp('curve'), 'color-curve');
});

test('what is keyed is written in the film as it is read, and shown still while it is dragged', () => {
  const m = markColor(OWN, {}, ['color-exposure', 'color-lift', 'color-curve-red', 'of-grain'], 0.5, F, 'a').motion;
  const w = writeMotion({ id: 'a', style: 'opacity: 0.5' }, m);
  const said = Object.fromEntries(Object.entries(w.keyframes).filter(([, v]) => v)) as Record<string, string>;
  assert.deepEqual(readMotion({ id: 'a', style: w.style }, said), m);
  const animation = /animation: ([^;]+)/.exec(w.style)![1]!;
  assert.doesNotMatch(stillColor(animation, 'of-grain')!, /of-grain/);
  assert.match(stillColor(animation, 'of-grain')!, /color-exposure .*color-lift/);
  assert.equal(stillColor('a--of-grain 1s linear both', 'of-grain'), null);
  assert.deepEqual([ops(LAYER).length > 0, hslOf(null)?.red.hue, primaryWheelsOf(null).lift.r], [true, 0, 1]);
});

test('a layer over the first moves by itself, by its number', () => {
  const motion: Motion = { 'color-exposure': [{ t: 0, v: 0 }], 'color-exposure-2': [{ t: 0, v: 0 }, { t: 2, v: 1 }], 'color-filter': [{ t: 0, v: 50 }] };
  assert.deepEqual([atLayer('color-exposure', 2), atLayer('of-grain', 3), atLayer('color-filter', 2)], ['color-exposure-2', 'of-grain-3', 'color-filter']);
  const e = editLayer(LAYER, motion, 1, F, { edit: (old) => withAdjust(old, { exposure: -1, contrast: 5 }) }, 'a~2', 2)!;
  assert.deepEqual([at(e.motion, 'color-exposure-2'), at(e.motion, 'color-exposure')], [[[0, 0], [1, -1], [2, 1]], [[0, 0]]]);
  assert.deepEqual([adjustOf(e.layer).contrast, adjustOf(e.layer).exposure], [5, 0.5]);
  /* a mark of it, and of where it works */
  let m = markColor(OWN, {}, ['color-contrast-2'], 0, F, 'a~2');
  assert.deepEqual(at(m.motion, 'color-contrast-2'), [[0, 20]]);
  m = markColor({ ...OWN, place: { x: 30, y: 40 } }, {}, ['color-place-x-2'], 1, F, 'a~2');
  assert.deepEqual([at(m.motion, 'color-place-x-2'), m.layer], [[[1, 30]], undefined]);
  m = markColor(OWN, m.motion, ['color-place-x-2'], 1, F, 'a~2');
  assert.deepEqual([m.motion, m.place], [{}, { x: 30 }]);
  /* the first taken away: the second's are the first's; how strong the filter is stays */
  assert.deepEqual(relayered(motion, (n) => (n === 1 ? null : n - 1)), { 'color-exposure': motion['color-exposure-2'], 'color-filter': motion['color-filter'] });
  assert.equal(relayered(motion, (n) => n), motion);
});
