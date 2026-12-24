import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { clipLevels, levelAt } from '@openfilm/film/page';
import { fadeFilter, levelOf } from 'openfilm/kernel/media-tools';
import { planSound, type Key, type PlanClip } from './plan.ts';

const voice: PlanClip = {
  id: 'talk', role: 'voice', startMs: 0, endMs: 10_000,
  speech: [[2000, 3100]], activeDb: -26, peakDb: -10,
};
const bed: PlanClip = { id: 'music', role: 'music', startMs: 0, endMs: 10_000, volume: 0.4 };
const near = (got: number, want: number, tolerance = 0.001) =>
  assert.ok(Math.abs(got - want) <= tolerance, `got ${got}, expected ${want} ±${tolerance}`);

test('dialogue uses unscaled active RMS, caps boosts and leaves a dB below the clip peak', () => {
  const clips = [
    voice, { ...voice, id: 'up', volume: 0.5, peakDb: -3 },
    { ...voice, id: 'down', activeDb: -14, peakDb: -2 },
    { ...voice, id: 'quiet', activeDb: -45, peakDb: -25 },
  ];
  const { changes } = planSound(clips);
  assert.deepEqual(changes.map(c => c.volume), [1.995, 1.258, 0.501, 2.818]);
  near(changes[0].db, 6, 0.01);
  near(changes[1].db, 8.02, 0.01);
  near(changes[2].db, -6, 0.01);
  // Reusing the original source measurement with the committed volumes does not apply another boost.
  assert.deepEqual(planSound(clips.map((c, i) => ({ ...c, volume: changes[i].volume }))).changes, []);
  assert.deepEqual(planSound([voice], { match: false }).changes, []);
  assert.deepEqual(planSound([voice], { targetDb: -26 }).changes, []);
});

test('empty, silent, disabled and invalid intervals make no edits', () => {
  const noChange = { changes: [], previewMs: null, protectedIds: [] };
  for (const override of [
    { muted: true }, { volume: 0 }, { speech: [] }, { speech: undefined }, { speed: 0 },
    { inMs: 5000 }, { endMs: 1000 }, { startMs: NaN }, { speech: [[5000, 2000], [0, Infinity]] as const },
  ]) assert.deepEqual(planSound([{ ...voice, ...override }, bed]), noChange);
  for (const range of [[0, 2000], [3100, 4000], [3000, 2000], [NaN, 4000]] as const) {
    assert.deepEqual(planSound([voice, bed], { range }), noChange);
  }
  for (const override of [{ activeDb: -Infinity }, { activeDb: null }, { peakDb: null }, { activeDb: -20.1 }]) {
    assert.deepEqual(planSound([{ ...voice, ...override }]), noChange);
  }
  assert.deepEqual(planSound([voice, bed], { match: false, duckDb: 0 }), noChange);
});

test('existing automation and locks survive. Audible locked dialogue still cues an editable bed', () => {
  const manual = [[0, 1, 'ease-in'], [2, 0.6]] as const;
  const clips = [
    { ...voice, locked: true }, { ...bed, id: 'protected', keys: manual }, { ...bed, id: 'fixed', locked: true },
    { ...bed, id: 'ignored', role: 'other' as const }, { ...bed, id: 'muted', muted: true }, bed,
  ];
  const before = structuredClone(clips);
  const plan = planSound(clips);
  assert.deepEqual(clips, before);
  assert.deepEqual(plan.protectedIds, ['talk', 'protected', 'fixed']);
  assert.deepEqual(plan.changes.map(c => c.id), ['music']);
  assert.equal(plan.changes[0].volume, undefined);
  assert.deepEqual(planSound([{ ...voice, keys: [[0, 0]] }, bed]).changes, []);
  assert.deepEqual(planSound([{ ...voice, keys: [[0, 1], [1, 0], [4, 0], [5, 1]] }, bed]).changes, []);
  assert.deepEqual(planSound([{ ...voice, keys: manual }]).protectedIds, ['talk']);
});

test('overlapping speakers, reordered phrases and short breaths form one smooth dip. Long gaps recover', () => {
  const first = { ...voice, speech: [[7000, 8000], [2000, 2700]] as const };
  const second = { ...voice, id: 'two', speech: [[2500, 3100], [3400, 4000]] as const };
  const { changes, previewMs } = planSound([bed, first, second], { match: false });
  assert.equal(previewMs, 1200);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].db, -10);
  assert.deepEqual(changes[0].keys, [
    [1.82, 1, 'ease-in-out'], [2, 0.3162], [4, 0.3162, 'ease-in-out'], [4.65, 1],
    [6.82, 1, 'ease-in-out'], [7, 0.3162], [8, 0.3162, 'ease-in-out'], [8.65, 1],
  ]);
  for (const [releaseMs, last] of [[1, 3.25], [500, 3.6], [2000, 4.6]]) {
    const { keys } = planSound([voice, bed], { match: false, releaseMs }).changes[0];
    assert.equal(keys?.at(-1)?.[0], last);
  }
});

test('the preview leads into the strongest music conflict or, without music, the largest correction', () => {
  const loud = { ...voice, id: 'loud', activeDb: -14, speech: [[6000, 7000]] as const };
  const soft = { ...voice, activeDb: -28 };
  assert.equal(planSound([loud, soft, bed]).previewMs, 1200);
  assert.equal(planSound([loud, soft]).previewMs, 1200);
  assert.equal(planSound([loud, soft, bed], { range: [5800, 6900] }).previewMs, 5800);
  assert.equal(planSound([loud, soft, { ...bed, startMs: 5500 }]).previewMs, 5200);
});

test('clip offsets, reverse, trims and playback speed map through film time to the bed source', () => {
  const talk = { ...voice, startMs: 1000, endMs: 5000, inMs: 6000, speed: 2, reverse: true,
    speech: [[4000, 5000], [8000, 10000], [14000, 14500]] as const };
  // Source 8–10 plays on the film at 3–4. The bed plays that second from source 6 down to 5.5.
  const song = { ...bed, startMs: 1000, endMs: 7000, inMs: 4000, speed: 0.5, reverse: true };
  const plan = planSound([talk, song], { duckDb: 6, match: false });
  assert.equal(plan.previewMs, 2200);
  assert.deepEqual(plan.changes[0].keys, [
    [5.175, 1, 'ease-in-out'], [5.5, 0.5012], [6, 0.5012, 'ease-in-out'], [6.09, 1],
  ]);
});

test('a selection through a sentence only changes the selected portion of either clip', () => {
  const { changes } = planSound([voice, bed], { range: [2100, 2800] });
  assert.equal(changes.length, 2);
  for (const { keys, volume, kind } of changes) {
    assert.ok(keys);
    assert.equal(volume, undefined);
    for (const t of [0, 2.1, 2.8, 8]) near(levelAt(keys, t), 1);
    near(levelAt(keys, 2.4), kind === 'match' ? 1.995 : 0.3162);
  }
  const tiny = planSound([voice, { ...bed, speed: 0.1 }], { range: [2100, 2101], match: false });
  assert.deepEqual(tiny.changes, []);
});

test('long interviews fit film.html’s 1000-point limit, keeping long pauses and the last speaker', () => {
  const speech = Array.from({ length: 330 }, (_, i): [number, number] => {
    const a = 2000 + i * 2500 + (i >= 300 ? 10_000 : 0);
    return [a, a + 1000];
  });
  const talk = { ...voice, speech, endMs: 860_000 };
  const music = { ...bed, endMs: talk.endMs };
  const { keys } = planSound([talk, music], { match: false, range: [500, 850_000] }).changes[0];
  assert.ok(keys && keys.length <= 1000);
  assert.ok(keys.every(([x], i) => !i || keys[i - 1][0] < x));
  for (const [start] of speech) near(levelAt(keys, start / 1000 + 0.5), 0.3162);
  near(levelAt(keys, 756), 1);
  near(levelAt(keys, 850), 1);
});

test('film preview, the sample mixer and the FFmpeg export filter agree throughout both ramps', (t) => {
  const keys: Key[] = planSound([voice, bed], { match: false }).changes[0].keys!;
  const levels = clipLevels({ overrides: [{ volume: keys }] }, { from: 0, to: 10, speed: 1 })!;
  const times = [0.4, 1.845, 1.91, 1.96, 2.2, 3.2, 3.425, 3.62, 3.9];
  for (const sec of times) near(levelOf(levels, sec), levelAt(levels, sec), 0.004);
  // A constant sample in, a gain measurement out. No file or audio device needed.
  const filter = fadeFilter({ in: 0, out: 0, length: 10, skip: 0, levels });
  const output = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.25:d=4:s=48000',
    '-af', filter, '-f', 'f32le', '-'], { windowsHide: true });
  if ((output.error as NodeJS.ErrnoException)?.code === 'ENOENT') return t.skip('FFmpeg is unavailable');
  assert.equal(output.status, 0, String(output.stderr));
  for (const sec of times) near(output.stdout.readFloatLE(4 * Math.round(sec * 48000)) * 4, levelAt(levels, sec), 0.004);
});
