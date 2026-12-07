import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VolumeEase } from '@openfilm/film/page';
import { clipKeys, copiedVolumeKey, curveAfter, hasVolume, keyLevelAt, keyMs, keySec, movedKey, pastedVolumeKey, segmentKeys, volumeAtLineY, volumeEdit, volumeKeysEdits, volumeLineY, volumeOf, volumeText, withCurve, withKeyAt, withLevels, withoutKey } from './clip-volume.ts';

test('the volume line: the loudest at the top, silence at the bottom, as is a little above the middle', () => {
  assert.equal(volumeLineY(5, 30), 0);
  assert.equal(volumeLineY(0, 30), 30);
  assert.equal(Math.round(volumeLineY(1, 30) * 10) / 10, 12.5);
  /* louder or quieter than a clip goes: at the ends */
  assert.equal(volumeLineY(9, 30), 0);
  assert.equal(volumeLineY(-1, 30), 30);
  /* the taper: −20 dB still has a quarter of the height under it */
  assert.ok(volumeLineY(0.1, 30) < 22.5);
});

test('the line let go: on the inspector\'s 0.1 dB steps, as is near where it sits, within the volumes a clip has', () => {
  assert.equal(volumeAtLineY(0, 30), 5);
  assert.equal(volumeAtLineY(30, 30), 0);
  assert.equal(volumeAtLineY(-8, 30), 5);
  assert.equal(volumeAtLineY(40, 30), 0);
  /* within 2 px of as is: exactly as is */
  const asIs = volumeLineY(1, 30);
  assert.equal(volumeAtLineY(asIs + 1.9, 30), 1);
  assert.equal(volumeAtLineY(asIs - 1.9, 30), 1);
  assert.notEqual(volumeAtLineY(asIs + 3, 30), 1);
  /* back and forth: where the line is drawn reads back as its volume */
  for (const v of [0.1, 0.5, 2, 3.162]) assert.ok(Math.abs(volumeAtLineY(volumeLineY(v, 30), 30) - v) / v < 0.012, String(v));
  /* no height: nothing to read, as is */
  assert.equal(volumeAtLineY(5, 0), 1);
});

test('a volume as the line says it', () => {
  assert.equal(volumeText(1), '0.0 dB');
  assert.equal(volumeText(0.5), '−6.0 dB');
  assert.equal(volumeText(2), '+6.0 dB');
  assert.equal(volumeText(0), '−∞ dB');
});

test('the edit is the inspector\'s: `volume` in film.html, `gainDb` in a film made of code; none when unchanged', () => {
  const sound = { kind: 'music', loc: 'film.html#1.0' };
  assert.deepEqual(volumeEdit(sound, 0.5), { loc: 'film.html#1.0', prop: 'volume', value: 0.5 });
  assert.equal(volumeEdit(sound, 1), null);
  assert.equal(volumeEdit({ ...sound, volume: 0.5 }, 0.5), null);
  assert.deepEqual(volumeEdit({ ...sound, volume: 0.5 }, 1), { loc: 'film.html#1.0', prop: 'volume', value: 1 });
  const coded = { kind: 'voice', loc: 'voices.json#0', gainDb: -6 };
  assert.equal(Math.round(volumeOf(coded) * 100) / 100, 0.5);
  assert.deepEqual(volumeEdit(coded, 0.25), { loc: 'voices.json#0', prop: 'gainDb', value: -12.041 });
  assert.deepEqual(volumeEdit(coded, 1), { loc: 'voices.json#0', prop: 'gainDb', value: null });
  /* a page, or a video without its own sound, has no volume */
  assert.equal(hasVolume({ kind: 'mg' }), false);
  assert.equal(hasVolume({ kind: 'video' }), false);
  assert.equal(hasVolume({ kind: 'video', ownAudio: true }), true);
  assert.equal(volumeEdit({ kind: 'video', loc: 'film.html#0.0' }, 0.5), null);
  assert.equal(volumeEdit({ kind: 'music' }, 0.5), null);
});

/* a sound on the film at 10 s for 4 s, playing its file from 2 s */
const bed = { kind: 'music', loc: 'film.html#2.0', startMs: 10_000, endMs: 14_000, inMs: 2000 };

test('a point stays on its second of the file: where it sits along the clip at its speed, backwards when reversed', () => {
  assert.equal(keyMs(bed, 3), 1000);
  assert.equal(keySec(bed, 1000), 3);
  /* twice as fast: 4 s on the film are 8 s of the file */
  const fast = { ...bed, speed: 2 };
  assert.equal(keyMs(fast, 4), 1000);
  assert.equal(keySec(fast, 1000), 4);
  /* reversed: the file's 6 s plays first */
  const back = { ...bed, reverse: true };
  assert.equal(keyMs(back, 6), 0);
  assert.equal(keyMs(back, 3), 3000);
  assert.equal(keySec(back, 3000), 3);
  /* in order along the clip, film.html's index kept */
  assert.deepEqual(clipKeys([[3, 1], [5, 0.5]], back), [{ ms: 1000, level: 0.5, i: 1 }, { ms: 3000, level: 1, i: 0 }]);
});

test('points added, moved, taken away: in order of the file\'s time, one at a frame, never past the points beside it', () => {
  const keys: [number, number][] = [[3, 1], [5, 0.25]];
  /* added half way: at the line's level there */
  const level = keyLevelAt(clipKeys(keys, bed), 2000);
  assert.equal(level, (1 - 0.5 * (1 - Math.cbrt(0.25))) ** 3);
  assert.deepEqual(withKeyAt(keys, bed, 2000, level, 40), [[3, 1], [4, Math.round(level * 1e4) / 1e4], [5, 0.25]]);
  /* added on a point (within half a frame): that point changed */
  assert.deepEqual(withKeyAt(keys, bed, 1010, 0.5, 40), [[3.01, 0.5], [5, 0.25]]);
  assert.deepEqual(withoutKey(keys, 0), [[5, 0.25]]);
  assert.equal(withoutKey([[3, 1]], 0), null);
  /* moved: up to a millisecond short of the next, never off the clip */
  assert.deepEqual(movedKey(keys, bed, 0, 9000, 0.5), [[4.999, 0.5], [5, 0.25]]);
  assert.deepEqual(movedKey(keys, bed, 1, -500, 0.25), [[3, 1], [3.001, 0.25]]);
  assert.deepEqual(movedKey(keys, bed, 1, 99_000, 0.25), [[3, 1], [6, 0.25]]);
  /* the line between two: both; before the first or after the last: that one */
  const shown = clipKeys(keys, bed);
  assert.deepEqual(segmentKeys(shown, 2000), [0, 1]);
  assert.deepEqual(segmentKeys(shown, 500), [0]);
  assert.deepEqual(segmentKeys(shown, 3500), [1]);
  assert.deepEqual(withLevels(keys, new Map([[0, 0.5], [1, 0.123456]])), [[3, 0.5], [5, 0.1235]]);
});

test('the edits of points: the first takes the clip\'s volume into it, the last gives back the level heard; one step', () => {
  const quiet = { ...bed, volume: 0.5 };
  /* the first point: its level times the clip's volume, the volume back to as is */
  assert.deepEqual(volumeKeysEdits(quiet, null, [[3, 1]]), [
    { loc: 'film.html#2.0', prop: 'volumeKeys', value: [[3, 0.5]] },
    { loc: 'film.html#2.0', prop: 'volume', value: null },
  ]);
  /* more points: as they are */
  assert.deepEqual(volumeKeysEdits(bed, [[3, 1]], [[3, 1], [4, 0.2]]), [{ loc: 'film.html#2.0', prop: 'volumeKeys', value: [[3, 1], [4, 0.2]] }]);
  /* none left: the level heard kept as its volume */
  assert.deepEqual(volumeKeysEdits(bed, [[3, 0.25]], null, 0.25), [
    { loc: 'film.html#2.0', prop: 'volumeKeys', value: null },
    { loc: 'film.html#2.0', prop: 'volume', value: 0.25 },
  ]);
  /* a clip without a sound, or not in film.html: nothing */
  assert.deepEqual(volumeKeysEdits({ kind: 'video', loc: 'film.html#0.0' }, null, [[1, 1]]), []);
  assert.deepEqual(volumeKeysEdits({ kind: 'music', loc: 'scene.html#t' }, null, [[1, 1]]), []);
});

test('a point\'s curve: the stretch after it along the clip, set and read as its menu does; a reversed clip keeps it on its file\'s point before, turned', () => {
  const keys: [number, number, VolumeEase?][] = [[3, 1], [4, 0.25], [5, 1]];
  /* forward: the curve sits on the point itself, its file's stretch to the next */
  const eased = withCurve(keys, bed, 0, 'ease-in');
  assert.deepEqual(eased, [[3, 1, 'ease-in'], [4, 0.25], [5, 1]]);
  assert.equal(curveAfter(eased, bed, 0), 'ease-in');
  assert.equal(curveAfter(eased, bed, 1), 'linear');
  assert.deepEqual(withCurve(eased, bed, 0, 'linear'), keys, 'Linear: no curve written');
  /* the last point has nothing after it: as it was, and Linear */
  assert.deepEqual(withCurve(keys, bed, 2, 'ease-out'), keys);
  assert.equal(curveAfter(keys, bed, 2), 'linear');
  /* reversed: the stretch after the file's 4 s along the clip is its file's 3 s → 4 s, played backwards */
  const back = { ...bed, reverse: true };
  const turned = withCurve(keys, back, 1, 'ease-in');
  assert.deepEqual(turned, [[3, 1, 'ease-out'], [4, 0.25], [5, 1]]);
  assert.equal(curveAfter(turned, back, 1), 'ease-in');
  assert.equal(curveAfter(turned, back, 0), 'linear', 'the file\'s first point is the clip\'s last');
  assert.deepEqual(withCurve(keys, back, 0, 'ease-in'), keys);
  /* as the clip shows them: each point with the curve after it along the clip */
  assert.deepEqual(clipKeys(turned, back).map((k) => k.ease), [undefined, 'ease-in', undefined]);
  assert.deepEqual(clipKeys(eased, bed).map((k) => k.ease), ['ease-in', undefined, undefined]);
  /* heard along the clip as the film hears it (film-doc clipLevels) */
  assert.ok(keyLevelAt(clipKeys(eased, bed), 1500) > keyLevelAt(clipKeys(keys, bed), 1500), 'ease-in: slow to fall, louder half way');
  assert.ok(keyLevelAt(clipKeys(turned, back), 2500) < keyLevelAt(clipKeys(keys, back), 2500), 'reversed, ease-in after its point: slow to rise, quieter half way');
});

test('a point\'s curve stays with it: moved, its level changed, others added or taken away, its clip\'s volume folded in', () => {
  const keys: [number, number, VolumeEase?][] = [[3, 1, 'ease-out'], [5, 0.25, 'ease-in-out'], [6, 1]];
  assert.deepEqual(movedKey(keys, bed, 0, 1500, 0.5), [[3.5, 0.5, 'ease-out'], [5, 0.25, 'ease-in-out'], [6, 1]]);
  assert.deepEqual(withLevels(keys, new Map([[1, 0.5]])), [[3, 1, 'ease-out'], [5, 0.5, 'ease-in-out'], [6, 1]]);
  assert.deepEqual(withoutKey(keys, 2), [[3, 1, 'ease-out'], [5, 0.25, 'ease-in-out']]);
  /* added between: Linear after it; added on a point: that point's level changed, its curve kept */
  assert.deepEqual(withKeyAt(keys, bed, 1000 + 500, 0.75, 40), [[3, 1, 'ease-out'], [3.5, 0.75], [5, 0.25, 'ease-in-out'], [6, 1]]);
  assert.deepEqual(withKeyAt(keys, bed, 3010, 0.5, 40), [[3, 1, 'ease-out'], [5.01, 0.5, 'ease-in-out'], [6, 1]]);
  assert.deepEqual(volumeKeysEdits({ ...bed, volume: 0.5 }, null, keys)[0]!.value, [[3, 0.5, 'ease-out'], [5, 0.125, 'ease-in-out'], [6, 0.5]]);
});

test('a point copied and pasted: as loud as it was heard, its curve after it with it, one there already replaced', () => {
  const keys: [number, number, VolumeEase?][] = [[3, 0.5, 'ease-in'], [5, 1]];
  const copied = copiedVolumeKey(keys, { ...bed, volume: 0.8 }, 0);
  assert.deepEqual(copied, { heard: 0.4, curve: 'ease-in' });
  /* onto a clip at half volume with points: its level there is what makes 0.4 heard */
  const half = { ...bed, volume: 0.5 };
  assert.deepEqual(pastedVolumeKey([[3, 1], [6, 1]], half, 2000, copied!, 40), { keys: [[3, 1], [4, 0.8, 'ease-in'], [6, 1]], i: 1 });
  /* onto a point there already: it is replaced */
  assert.deepEqual(pastedVolumeKey([[3, 1], [6, 1]], half, 1010, copied!, 40), { keys: [[3.01, 0.8, 'ease-in'], [6, 1]], i: 0 });
  /* onto one without: Linear after it, nothing to curve to */
  assert.deepEqual(pastedVolumeKey(null, half, 2000, copied!, 40), { keys: [[4, 0.8]], i: 0 });
  assert.equal(copiedVolumeKey(keys, bed, 7), null);
});
