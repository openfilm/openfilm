import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelAt, VOLUME_KEYS_MAX } from '@openfilm/film/page';
import { keySec } from './clip-volume.ts';
import { loweredKeys, onFilm, restLevel, speechSpans, type Span } from './lower-under-voices.ts';

/** A waveform of `ms` at 25 ms a peak: `room` everywhere, and `loud` syllables (100 ms on, 50 ms off) in `spoken`. */
const wave = (ms: number, spoken: readonly Span[], loud = 0.6, room = 0.01) => Array.from({ length: ms / 25 }, (_, i) => {
  const at = i * 25;
  return spoken.some(([a, b]) => at >= a && at < b) && at % 150 < 100 ? loud : room;
});
const near = (a: readonly Span[], b: readonly Span[], ms = 60) => {
  assert.equal(a.length, b.length, JSON.stringify(a));
  a.forEach((s, i) => s.forEach((v, k) => assert.ok(Math.abs(v - b[i]![k]!) <= ms, JSON.stringify(a))));
};
const music = { startMs: 0, endMs: 20_000 };
const low = 0.251;

test('speech is found whether it is loud or recorded low, over the noise of its room, without clicks or silence', () => {
  const spoken: Span[] = [[1000, 3000], [6000, 7000]];
  near(speechSpans(wave(10_000, spoken), 25, 0, 10_000), spoken);
  near(speechSpans(wave(10_000, spoken, 0.05, 0.004), 25, 0, 10_000), spoken);
  near(speechSpans(wave(10_000, spoken, 0.9, 0.05), 25, 0, 10_000), spoken);
  /* the part of the file the clip plays */
  near(speechSpans(wave(10_000, spoken), 25, 2000, 5000), [[2000, 3000]]);
  const click = wave(10_000, spoken);
  click[180] = 1;
  near(speechSpans(click, 25, 0, 10_000), spoken);
  assert.deepEqual(speechSpans(wave(5000, []), 25, 0, 5000), []);
  assert.deepEqual(speechSpans([], 25, 0, 5000), []);
});

test('one line in a long noisy clip is found, and noise alone is not speech', () => {
  const spoken: Span[] = [[20_000, 26_000]];
  /* the room as a camera hears it, up and down around `room` */
  const noisy = (ms: number, said: readonly Span[], room: number) => wave(ms, said).map((p, i) => Math.max(p === 0.6 ? p : 0, room * (0.8 + 0.4 * Math.abs(Math.sin(i * 1.7)))));
  for (const room of [0.012, 0.02, 0.05]) {
    near(speechSpans(noisy(120_000, spoken, room), 25, 0, 120_000), spoken);
    assert.deepEqual(speechSpans(noisy(60_000, [], room), 25, 0, 60_000), []);
  }
  /* somebody speaking all through it, with no silence to tell the room from */
  near(speechSpans(wave(10_000, [[0, 10_000]]), 25, 0, 10_000), [[0, 10_000]]);
});

test('speech lands on the film where a trimmed, faster or reversed clip plays it', () => {
  assert.deepEqual(onFilm({ startMs: 5000, endMs: 7000, inMs: 1000, speed: 2 }, [[2000, 3000]]), [[5500, 6000]]);
  assert.deepEqual(onFilm({ startMs: 5000, endMs: 7000, inMs: 1000, speed: 2, reverse: true }, [[2000, 3000]]), [[6000, 6500]]);
});

test('the music is down as the first word starts, stays down through a breath, and comes back after the last', () => {
  const plan = loweredKeys(music, [[4000, 5000], [6000, 8000], [12_000, 13_000]], -12)!;
  assert.deepEqual(plan, { places: 2, keys: [
    [3.75, 1], [4, low], [8.2, low], [8.8, 1], [11.75, 1], [12, low], [13.2, low], [13.8, 1],
  ] });
  assert.equal(loweredKeys(music, [[21_000, 22_000]], -12), null);
  assert.equal(loweredKeys(music, [], -12), null);
});

test('it starts down under a voice already speaking, and keeps a trimmed clip\'s own time', () => {
  const { keys } = loweredKeys(music, [[-500, 2000]], -12)!;
  assert.equal(levelAt(keys, 0), low);
  assert.equal(levelAt(keys, 3), 1);
  const clip = { startMs: 10_000, endMs: 20_000, inMs: 30_000, speed: 2, reverse: true };
  const back = loweredKeys(clip, [[12_000, 14_000]], -12)!.keys;
  assert.equal(levelAt(back, keySec(clip, 3000)), low);
  assert.equal(levelAt(back, keySec(clip, 1000)), 1);
  assert.equal(levelAt(back, keySec(clip, 6000)), 1);
});

test('lowered again, it goes by the level it has when nobody speaks', () => {
  const once = loweredKeys(music, [[4000, 5000]], -18, 0.5)!.keys;
  assert.equal(restLevel(once), 0.5);
  assert.deepEqual(loweredKeys(music, [[4000, 5000]], -6, restLevel(once)), loweredKeys(music, [[4000, 5000]], -6, 0.5));
  assert.equal(restLevel(null), 1);
});

test('a long film keeps to the most points a clip can have', () => {
  const speech = Array.from({ length: 900 }, (_, i): Span => [i * 5000, i * 5000 + 1000 + (i % 7) * 400]);
  const { keys } = loweredKeys({ startMs: 0, endMs: 4_500_000 }, speech, -12)!;
  assert.ok(keys.length > 0 && keys.length <= VOLUME_KEYS_MAX);
  assert.ok(keys.every((k, i) => !i || k[0] > keys[i - 1]![0]));
  for (const [from, to] of speech) assert.equal(levelAt(keys, (from + to) / 2000), low);
});
