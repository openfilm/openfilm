import assert from 'node:assert/strict';
import { test } from 'node:test';
import { valueAt, maskDefault, type KeyedProp, type Motion } from '@openfilm/film/page';
import { areaOf, evened, followPieces, maskFollowed, pictureIn, regionIn, replaced, stepsIn, stepsWithin, thinned, type FollowAsk, type FoundPlace, type Shown, type Step } from './follow-clip.ts';

const near = (a: number, b: number, by = 0.01, why = '') => assert.ok(Math.abs(a - b) <= by, `${why} ${a} and not ${b}`);
const wide: Shown = { own: { w: 1920, h: 1080 }, box: { w: 960, h: 540 }, fit: 'contain', position: [50, 50], flip: null };
const parts = { place: true, size: true, turn: true };
const at = (motion: Motion, prop: KeyedProp, t: number) => valueAt(prop, motion[prop], t) as number;

test('where a file\'s picture is in its clip\'s box, however it fills it', () => {
  assert.deepEqual(pictureIn(wide), { x: 0, y: 0, w: 960, h: 540 });
  /* upright box: letterboxed, or cut left and right, at the side it is kept to */
  assert.deepEqual(pictureIn({ ...wide, box: { w: 540, h: 960 } }), { x: 0, y: (960 - 303.75) / 2, w: 540, h: 303.75 });
  const cover = pictureIn({ ...wide, box: { w: 540, h: 960 }, fit: 'cover', position: [0, 50] });
  near(cover.x, 0); near(cover.w, 960 * (16 / 9)); near(cover.h, 960);
  const fill = pictureIn({ ...wide, box: { w: 500, h: 500 }, fit: 'fill' });
  near(fill.x, 0); near(fill.y, 0); near(fill.w, 500); near(fill.h, 500);
});

test('a region of the box is one of the picture, and what is found there comes back to the same place', () => {
  const area = { x: 30, y: 40, w: 20, h: 25, turn: 15, round: true };
  for (const shown of [wide, { ...wide, box: { w: 540, h: 960 }, fit: 'cover', position: [30, 50] as const }, { ...wide, box: { w: 700, h: 900 } },
    { ...wide, flip: { x: true, y: false } }, { ...wide, box: { w: 540, h: 960 }, fit: 'cover', position: [80, 50] as const, flip: { x: true, y: true } }] satisfies Shown[]) {
    const region = regionIn(shown, area)!;
    assert.ok(region, JSON.stringify(shown));
    const [step] = stepsIn(shown, [{ t: 2, x: region.x, y: region.y, size: 1, turn: 0, sure: 1 }], (s) => s / 2);
    near(step!.x, 0.3 * shown.box.w); near(step!.y, 0.4 * shown.box.h); near(step!.t, 1);
    /* its size on the picture is the same share of the box */
    const pic = pictureIn(shown);
    near((region.w / 100) * pic.w, 0.2 * shown.box.w); near((region.h / 100) * pic.h, 0.25 * shown.box.h);
  }
  /* mirrored one way, it turns the other way, and goes the other way across */
  const flipped: Shown = { ...wide, flip: { x: true, y: false } };
  assert.equal(regionIn(flipped, area)!.turn, -15);
  const [a, b] = stepsIn(flipped, [{ t: 0, x: 20, y: 50, size: 1, turn: 0, sure: 1 }, { t: 1, x: 30, y: 50, size: 1.2, turn: 5, sure: 1 }], (s) => s);
  near(b!.x - a!.x, -96); assert.equal(b!.turn, -5); assert.equal(b!.size, 1.2);
  /* off the picture there is nothing under it */
  assert.equal(regionIn({ ...wide, box: { w: 540, h: 960 } }, { ...area, y: 5, h: 10 }), null);
});

test('played backwards or faster, the places come in the clip\'s own order and time', () => {
  const places: FoundPlace[] = [0, 1, 2, 3, 4].map((t) => ({ t, x: 10 + t * 10, y: 50, size: 1, turn: 0, sure: 1 }));
  const steps = stepsIn(wide, places, (s) => (4 - s) / 2);
  assert.deepEqual(steps.map((s) => s.t), [0, 0.5, 1, 1.5, 2]);
  near(steps[0]!.x, 480); near(steps[4]!.x, 96);
  assert.deepEqual(stepsWithin(steps, 1.2, 0.04).map((s) => s.t), [0, 0.5, 1]);
  assert.deepEqual(stepsWithin(steps.map((s) => ({ ...s, t: s.t - 0.02 })), 1.5, 0.04).map((s) => Math.round(s.t * 100) / 100), [0, 0.48, 0.98, 1.48]);
});

test('evened, what trembles is still and what moves goes on as it did, its ends where they were', () => {
  const steps: Step[] = Array.from({ length: 101 }, (_, i) => ({ t: i / 25, x: 100 + i * 4 + (i % 2 ? 1.5 : -1.5), y: 200, size: 1, turn: 0 }));
  const even = evened(steps, 0.05);
  for (let i = 5; i < 96; i += 1) near(even[i]!.x, 100 + i * 4, 0.45, `at ${i}`);
  assert.equal(even[0]!.x, steps[0]!.x); assert.equal(even[100]!.x, steps[100]!.x);
  assert.deepEqual(evened(steps, 0), steps);
});

test('as few keyframes as say the same', () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({ t: i / 25, v: [i < 50 ? i : 50, i < 50 ? 0 : (i - 50) * 2] }));
  const few = thinned(rows, [0.5, 0.5]);
  assert.deepEqual(few.map((r) => r.t), [0, 2, 4]);
  const curve = Array.from({ length: 101 }, (_, i) => ({ t: i / 25, v: [100 * Math.sin(i / 20)] })), kept = thinned(curve, [1]);
  assert.ok(kept.length < 30 && kept.length > 6, String(kept.length));
  for (const row of curve) {
    const b = kept.findIndex((k) => k.t >= row.t), to = kept[b]!, from = kept[Math.max(0, b - 1)]!;
    near(row.v[0]!, to.t === from.t ? to.v[0]! : from.v[0]! + ((to.v[0]! - from.v[0]!) * (row.t - from.t)) / (to.t - from.t), 1.001, `at ${row.t}`);
  }
});

test('put in place of the keyframes there were over that time, and no others', () => {
  const keys = [{ t: 0, v: 1 }, { t: 1, v: 2 }, { t: 2, v: 3 }, { t: 3, v: 4 }];
  assert.deepEqual(replaced(keys, [{ t: 0.99, v: 9 }, { t: 2.01, v: 8 }], 0.04), [{ t: 0, v: 1 }, { t: 0.99, v: 9 }, { t: 2.01, v: 8 }, { t: 3, v: 4 }]);
  assert.deepEqual(replaced(undefined, [{ t: 0, v: 1 }], 0.04), [{ t: 0, v: 1 }]);
  assert.deepEqual(replaced(keys, [], 0.04), keys);
});

test('a mask goes with what is under it: its place, its size and its turn, each only if asked', () => {
  const box = { w: 960, h: 540 }, mask = { ...maskDefault('rect', box), x: 25, y: 50, w: 20, h: 30, rotate: 170 };
  const steps: Step[] = Array.from({ length: 76 }, (_, i) => ({ t: i / 25, x: 240 + i * 4, y: 270 - i, size: 1 + i / 150, turn: i / 5 }));
  const motion = maskFollowed(mask, {}, steps, box, parts, 0.04);
  assert.deepEqual(Object.keys(motion).sort(), ['mask-h', 'mask-rotate', 'mask-w', 'mask-x', 'mask-y']);
  for (const i of [0, 20, 50, 75]) {
    near(at(motion, 'mask-x', i / 25), ((240 + i * 4) / 960) * 100, 0.1); near(at(motion, 'mask-y', i / 25), ((270 - i) / 540) * 100, 0.2);
    near(at(motion, 'mask-w', i / 25), 20 * (1 + i / 150), 0.1); near(at(motion, 'mask-h', i / 25), 30 * (1 + i / 150), 0.15);
    /* past half a turn it goes on, not back round */
    near(at(motion, 'mask-rotate', i / 25), 170 + i / 5, 0.35);
  }
  assert.equal(motion['mask-x']!.length, 2, 'a straight way is two keyframes');
  assert.deepEqual(motion['mask-x']!.map((k) => k.t), motion['mask-y']!.map((k) => k.t), 'both of its place at the same moments');
  assert.deepEqual(Object.keys(maskFollowed(mask, {}, steps, box, { ...parts, size: false, turn: false }, 0.04)).sort(), ['mask-x', 'mask-y']);
  /* what was keyed besides stays, and so does what comes after */
  const feather = [{ t: 0, v: 5 }, { t: 1, v: 10 }], had: Motion = { 'mask-feather': feather, 'mask-x': [{ t: 1, v: 0 }, { t: 5, v: 70 }] };
  const next = maskFollowed(mask, had, steps, box, parts, 0.04);
  assert.deepEqual(next['mask-feather'], feather);
  assert.deepEqual(next['mask-x']!.at(-1), { t: 5, v: 70 });
  assert.equal(next['mask-x']!.filter((k) => k.t === 1).length, 0);
});

test('a line and a band go by what is around their middle, and have no width of their own to change', () => {
  const box = { w: 1000, h: 500 };
  const line = areaOf({ ...maskDefault('linear', box), x: 40, y: 60 }, box);
  near((line.w / 100) * box.w, 150); near((line.h / 100) * box.h, 150); assert.equal(line.round, false);
  const steps: Step[] = [0, 1, 2].map((t) => ({ t, x: 400 + t * 10, y: 300, size: 1 + t, turn: t }));
  assert.deepEqual(Object.keys(maskFollowed({ ...maskDefault('linear', box) }, {}, steps, box, parts, 0.04)).sort(), ['mask-rotate', 'mask-x', 'mask-y']);
  assert.deepEqual(Object.keys(maskFollowed({ ...maskDefault('mirror', box) }, {}, steps, box, parts, 0.04)).sort(), ['mask-h', 'mask-rotate', 'mask-x', 'mask-y']);
  assert.equal(areaOf({ ...maskDefault('ellipse', box), w: 30 }, box).round, true);
});

test('through pieces with a picture of their own: on from where it was at each joint, and back', async () => {
  /* goes 10 % a second, grows a tenth a second, turns 2 degrees a second */
  const x = (t: number) => 20 + 10 * t, pieces = [{ from: 0, to: 1 }, { from: 1, to: 2.5 }, { from: 2.5, to: 4 }];
  const asked: [number, FollowAsk][] = [];
  const read = (lostAt = Infinity) => async (piece: (typeof pieces)[number], ask: FollowAsk, onFound: (p: FoundPlace[]) => void) => {
    asked.push([pieces.indexOf(piece), ask]);
    const place = (t: number) => ({ t, x: ask.region.x + 10 * (t - ask.at), y: ask.region.y, size: (1 + t / 10) / (1 + ask.at / 10), turn: 2 * (t - ask.at), sure: 1 });
    let end: 'over' | 'lost' = 'over', back: 'over' | 'lost' = 'over';
    for (let t = ask.at; t <= ask.to + 1e-9; t += 0.25) { if (t > lostAt) { end = 'lost'; break; } onFound([place(t)]); }
    for (let t = ask.at - 0.25; t >= ask.from - 1e-9; t -= 0.25) { if (t > lostAt) { back = 'lost'; break; } onFound([place(t)]); }
    return { end, back };
  };
  const region = { x: x(1.5), y: 50, w: 20, h: 30, turn: 5, round: false }, found: FoundPlace[] = [];
  assert.deepEqual(await followPieces(pieces, { at: 1.5, from: 0, to: 4, region }, read(), (p) => found.push(...p)), { end: 'over', back: 'over' });
  assert.deepEqual(asked.map(([i, a]) => [i, a.at, a.from, a.to]), [[1, 1.5, 1, 2.5], [2, 2.5, 2.5, 4], [0, 1, 0, 1]]);
  near(asked[1]![1].region.x, x(2.5)); near(asked[1]![1].region.w, 20 * (1.25 / 1.15)); near(asked[1]![1].region.turn, 7);
  near(asked[2]![1].region.x, x(1)); near(asked[2]![1].region.turn, 4);
  for (const p of found) { near(p.x, x(p.t), 0.01, `at ${p.t}`); near(p.size, (1 + p.t / 10) / 1.15); near(p.turn, 2 * (p.t - 1.5)); }
  assert.equal(Math.min(...found.map((p) => p.t)), 0); assert.equal(Math.max(...found.map((p) => p.t)), 4);
  /* lost in the second, the third is not looked at; a part of them is only those */
  asked.length = 0;
  assert.deepEqual(await followPieces(pieces, { at: 1.5, from: 0.5, to: 4, region }, read(2), () => {}), { end: 'lost', back: 'over' });
  assert.deepEqual(asked.map(([i, a]) => [i, a.at, a.from, a.to]), [[1, 1.5, 1, 2.5], [0, 1, 0.5, 1]]);
  asked.length = 0;
  await followPieces(pieces, { at: 4, from: 3, to: 4, region }, read(), () => {});
  assert.deepEqual(asked.map(([i, a]) => [i, a.at, a.from, a.to]), [[2, 4, 3, 4]]);
});
