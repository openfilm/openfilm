import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageSpeed, curveAverage, readMotion, volumeKeysWithin, writeMotion, type Motion } from '@openfilm/film/page';
import type { VolumeKey } from './clip-volume.ts';
import { keyedBoxes, pieceMotion, piecesOf, saidInPage, shotInHand, stretchOf, wholeMotion, wholeShot, wholeVolumeKeys, type BoxChange, type ShotPiece } from './whole-shot.ts';

const piece = (over: Partial<ShotPiece>): ShotPiece => ({ src: 'media/people.mp4', startMs: 0, endMs: 1000, inMs: 0, loc: 'film.html#0.0', ...over });

test('a shot its transition cut into a head and its rest is one shot', () => {
  const head = piece({ startMs: 3000, endMs: 3600, inMs: 500, loc: 'film.html#4.0' });
  const rest = piece({ startMs: 3600, endMs: 8000, inMs: 1100, loc: 'film.html#0.1' });
  const shot = wholeShot([rest, head]);
  assert.equal(shot?.first, head, 'in the order they are played, however they were picked');
  assert.equal(shot?.last, rest);
  assert.equal(shot?.main, rest, 'the longest stands for it');
  assert.equal(shot?.headApart, true, 'the transition fades its head in');
});

test('a piece from the very start of its file says no in point', () => {
  assert.ok(wholeShot([piece({ inMs: undefined }), piece({ startMs: 1000, endMs: 4000, inMs: 1000 })]));
  assert.equal(wholeShot([piece({ inMs: undefined }), piece({ inMs: undefined, startMs: 1000, endMs: 2000 })]), null, 'the same second twice is two clips');
});

test('the two halves of a clip cut by hand are one shot, on one track', () => {
  const shot = wholeShot([piece({}), piece({ startMs: 1000, endMs: 4000, inMs: 1000, loc: 'film.html#0.1' })]);
  assert.equal(shot?.headApart, false);
});

test('speed and direction are counted in what each piece plays', () => {
  assert.ok(wholeShot([piece({ speed: 2 }), piece({ speed: 2, startMs: 1000, endMs: 2000, inMs: 2000 })]));
  assert.equal(wholeShot([piece({ speed: 2 }), piece({ speed: 2, startMs: 1000, endMs: 2000, inMs: 1000 })]), null);
  assert.equal(wholeShot([piece({}), piece({ speed: 2, startMs: 1000, endMs: 2000, inMs: 1000 })]), null);
  /* backwards, the second piece plays the earlier part of the file */
  assert.ok(wholeShot([piece({ reverse: true, inMs: 2000 }), piece({ reverse: true, startMs: 1000, endMs: 3000, inMs: 0 })]));
  assert.equal(wholeShot([piece({ reverse: true, inMs: 0 }), piece({ reverse: true, startMs: 1000, endMs: 3000, inMs: 1000 })]), null);
});

test('a still in pieces is one shot; other clips are not', () => {
  const still = (over: Partial<ShotPiece>): ShotPiece => ({ src: 'media/poster.png', startMs: 0, endMs: 1000, anchor: { still: true }, ...over });
  assert.ok(wholeShot([still({}), still({ startMs: 1000, endMs: 2000 })]));
  assert.equal(wholeShot([piece({})]), null, 'one clip is a clip');
  assert.equal(wholeShot([]), null);
  assert.equal(wholeShot([piece({}), piece({ src: 'media/room.mp4', startMs: 1000, endMs: 2000, inMs: 1000 })]), null, 'two files');
  assert.equal(wholeShot([piece({}), piece({ startMs: 1500, endMs: 2500, inMs: 1000 })]), null, 'a gap between them');
  assert.equal(wholeShot([piece({}), piece({ startMs: 1000, endMs: 2000, inMs: 5000 })]), null, 'another part of the file');
  assert.equal(wholeShot([piece({ src: undefined }), piece({ src: undefined, startMs: 1000, endMs: 2000, inMs: 1000 })]), null);
});

test('the pieces of a shot play one stretch of its file', () => {
  const placed = ({ startMs, endMs, inMs }: ShotPiece) => ({ startMs, endMs, inMs });
  const head = piece({ inMs: undefined, speed: 2 }), rest = piece({ speed: 2, startMs: 1000, endMs: 4000, inMs: 2000, loc: 'film.html#0.1' });
  const whole = stretchOf(wholeShot([head, rest])!);
  assert.deepEqual(placed(whole), { startMs: 0, endMs: 4000, inMs: 0 });
  assert.equal(whole.loc, rest.loc, 'the longest stands for it');
  /* backwards, it begins with the later part of the file */
  const back = wholeShot([piece({ reverse: true, inMs: 2000 }), piece({ reverse: true, startMs: 1000, endMs: 3000, inMs: 0 })])!;
  assert.deepEqual(placed(stretchOf(back)), { startMs: 0, endMs: 3000, inMs: 0 });
});

test('pieces of a shot whose speed changes have the same points, each its own average; together they have the shot\'s', () => {
  const curve: [number, number][] = [[0, 1], [2, 4], [6, 1]];
  const lasts = (from: number, to: number) => ((to - from) / curveAverage(curve, from, to)) * 1000;
  const part = (from: number, to: number, startMs: number) => piece({ inMs: from * 1000, startMs, endMs: startMs + lasts(from, to), speed: averageSpeed((to - from) * 1000, lasts(from, to)), curve });
  const head = part(0, 2, 0), rest = part(2, 6, lasts(0, 2));
  const shot = wholeShot([head, rest])!;
  assert.ok(shot);
  const one = stretchOf(shot);
  assert.deepEqual([one.startMs, one.inMs, one.curve], [0, 0, curve]);
  assert.ok(Math.abs(one.speed! - curveAverage(curve, 0, 6)) < 1e-3);
  assert.equal(wholeShot([head, { ...rest, curve: [[0, 1], [6, 2]] }]), null, 'another curve is another clip');
});

/** Keyframes as film.html gives them back once written. */
const kept = (motion: Motion, id: string): Motion => { const w = writeMotion({ id }, motion); return readMotion({ id, style: w.style }, w.keyframes as Record<string, string>); };

test('a shot’s keyframes are those of the one clip it is, whichever piece has them', () => {
  const whole: Motion = {
    translate: [{ t: 0, v: [0, 0] }, { t: 3, v: [100, 33], ease: 'ease-out' }],
    opacity: [{ t: 0.25, v: 1 }, { t: 1, v: 0.2 }],
    'color-exposure': [{ t: 2, v: 0 }, { t: 3.5, v: 1.7 }],
  };
  /* as a cut at 0.7 and another at 2.2 leave them, rounded as they are written */
  const from = [0, 0.7, 2.2], pieces = from.map((at, i) => kept(pieceMotion(whole, at), `p${i}`));
  assert.deepEqual(wholeMotion(pieces, from), kept(whole, 'w'));
  assert.deepEqual(pieceMotion(whole, 0), whole);
  assert.deepEqual(wholeMotion([{}, {}], [0, 1]), {});

  /* a later piece changed by itself: each one's own for its part */
  const apart = wholeMotion([pieces[0]!, { opacity: [{ t: 0, v: 0.5 }, { t: 1, v: 0.9 }] }, {}], from);
  assert.deepEqual(apart.opacity, [{ t: 0.25, v: 1 }, { t: 0.7, v: 0.5 }, { t: 1.7, v: 0.9 }]);
  assert.deepEqual(apart.translate, [{ t: 0, v: [0, 0] }], 'what the later ones have none of is the first one’s alone');
});

test('a shot’s volume points are its file’s, without the ones a cut put at its ends', () => {
  const keys: [number, number, 'ease-in'?][] = [[0.5, 1], [4, 0.2], [6, 0.8]];
  const times = [[0, 2], [2, 5], [5, 9]], pieces = times.map(([a, b]) => piece({ startMs: a! * 1000, endMs: b! * 1000, inMs: a! * 1000 }));
  const whole = (list: readonly VolumeKey[]) => wholeVolumeKeys(pieces, times.map((time) => volumeKeysWithin(list, time)));
  const parts = times.map((time) => volumeKeysWithin(keys, time));
  assert.deepEqual(parts.map((p) => p.length), [2, 3, 2], 'a point at each cut the line goes on past');
  assert.deepEqual(whole(keys), keys);
  assert.deepEqual(wholeVolumeKeys(pieces, [null, null, null]), null);
  assert.deepEqual(wholeVolumeKeys(pieces, [[[1, 0.5]], null, null]), [[1, 0.5]]);
  /* one the line bends at is a point of its own, though a cut is there */
  assert.deepEqual(wholeVolumeKeys(pieces, [[[0, 1], [2, 0]], [[2, 0], [4, 1]]]), [[0, 1], [2, 0], [4, 1]]);
  /* one point, held on through the cuts: still one; two as loud as each other, both the person's: both */
  assert.deepEqual(whole([[1, 0.5]]), [[1, 0.5]]);
  assert.deepEqual(whole([[7, 0.5]]), [[7, 0.5]]);
  assert.deepEqual(whole([[1, 0.5], [7, 0.5]]), [[1, 0.5], [7, 0.5]]);
  /* played backwards, the cut is where the earlier piece starts in the file */
  const back = [piece({ reverse: true, inMs: 2000, endMs: 2000 }), piece({ reverse: true, startMs: 2000, endMs: 4000, inMs: 0 })];
  assert.deepEqual(wholeVolumeKeys(back, [[[2, 0.5], [3, 0.5]], [[2, 0.5]]]), [[3, 0.5]]);
});

test('a box moved while it moves by keyframes: a keyframe there, the shot’s whichever piece it is on', () => {
  const own = { w: 1920, h: 1080 }, frame = 1 / 30;
  const change = (over: Partial<BoxChange>): BoxChange => ({ ...piece({}), was: { x: 10, y: 20 }, now: { x: 30, y: 25 }, own, motion: {}, ...over });
  assert.deepEqual(keyedBoxes([change({})], 500, frame), [null], 'nothing moves: its box is its box');
  const whole: Motion = { translate: [{ t: 0, v: [0, 0] }, { t: 3, v: [300, 0] }] };
  const [one] = keyedBoxes([change({ endMs: 4000, motion: whole })], 1000, frame);
  assert.deepEqual([one!.box, one!.motion.translate], [{ x: 10, y: 20 }, [{ t: 0, v: [0, 0] }, { t: 1, v: [120, 5] }, { t: 3, v: [300, 0] }]]);
  assert.deepEqual(keyedBoxes([change({ endMs: 4000, motion: whole })], 5000, frame), [null], 'the playhead off it');

  /* a head and its rest, the playhead on the rest: both have the shot's keyframe, neither is moved apart */
  const head = change({ endMs: 1000, motion: whole, loc: 'film.html#2.0' });
  const rest = change({ startMs: 1000, endMs: 4000, inMs: 1000, motion: pieceMotion(whole, 1), loc: 'film.html#0.1' });
  const next = keyedBoxes([rest, head], 2000, frame);
  assert.deepEqual(next.map((n) => n!.box), [{ x: 10, y: 20 }, { x: 10, y: 20 }]);
  assert.deepEqual(next[1]!.motion.translate, [{ t: 0, v: [0, 0] }, { t: 2, v: [220, 5] }, { t: 3, v: [300, 0] }]);
  assert.deepEqual(next[0]!.motion.translate, [{ t: 0, v: [110, 2.5] }, { t: 1, v: [220, 5] }, { t: 2, v: [300, 0] }]);
  /* with another clip beside them, which is moved as it is */
  const other = change({ src: 'media/room.mp4', loc: 'film.html#1.0' });
  assert.deepEqual(keyedBoxes([head, other, rest], 2000, frame).map(Boolean), [true, false, true]);
});

test('halves put apart, or saying other words, stay two clips', () => {
  const wide = { x: 0, y: 0, w: 640, h: 360 }, close = { x: -64, y: -36, w: 768 };
  const halves = (a: Partial<ShotPiece>, b: Partial<ShotPiece>) => [piece(a), piece({ startMs: 1000, endMs: 2000, inMs: 1000, ...b })];
  assert.equal(shotInHand(halves({ box: wide }, { box: close })), null, 'a punch-in');
  assert.equal(shotInHand(halves({}, { box: close })), null);
  assert.ok(shotInHand(halves({ box: close }, { box: { ...close } })));
  assert.ok(shotInHand(halves({}, { box: null })));
  assert.equal(shotInHand(halves({ box: wide }, { box: { ...wide, x: 40 } })), null, 'moved');
  assert.equal(shotInHand(halves({ box: wide }, { box: { ...wide, r: 10 } })), null, 'turned');
  assert.ok(shotInHand(halves({ box: wide }, { box: { ...wide, r: 0 } })));
  assert.ok(wholeShot(halves({ box: wide }, { box: close })), 'heard as one all the same');
  assert.equal(piecesOf(...((p) => [p[0]!, p] as const)(halves({ box: wide }, { box: close }))).length, 1);
  const words = (b: ShotPiece) => (b.startMs ? ['two'] : ['one']);
  assert.equal(shotInHand(halves({}, {}), words), null);
  assert.ok(shotInHand(halves({}, {}), () => ['one']));
  assert.ok(shotInHand(halves({ loc: 'film.html#4.0' }, {}), words), 'a transition’s head is of the same shot');
  assert.deepEqual(saidInPage([{ fade: [0.2, 0] }, { at: 'h1', text: 'two' }]), [{ at: 'h1', text: 'two' }]);
  assert.deepEqual([saidInPage(null), saidInPage(undefined)], [[], []]);
});
