import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stretchOf, wholeShot, type ShotPiece } from './whole-shot.ts';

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
