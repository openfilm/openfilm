import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measure, summarize } from './analysis.mjs';

const levels = (rms) => ({ rms, peak: Math.max(...rms), peaks: [1, 0.1234567, 0], step: 0.025 });
const frames = (db, count) => Array(count).fill(db);

test('quiet stretches estimate the floor but do not dilute the volume of the words', () => {
  const result = summarize(levels([...frames(-48, 10), ...frames(-22, 20), ...frames(-48, 10)]), 5, 6, []);
  assert.equal(result.method, 'energy');
  assert.equal(result.noiseDb, -48);
  assert.ok(Math.abs(result.activeDb + 22) < 0.001);
  assert.deepEqual(result.ranges, [[5.25, 5.75]]);
  assert.deepEqual(result.peaks, [1, 0.12346, 0]);
});

test('transcript cues use source time, trim to the selection and ignore loud non-speech', () => {
  const signal = levels([...frames(-20, 8), ...frames(-8, 24), ...frames(-20, 8)]);
  const result = summarize(signal, 2, 3, [{ start: 2.8, end: 4 }, { start: 1, end: 2.2 }]);
  assert.equal(result.method, 'transcript');
  assert.equal(result.noiseDb, null);
  assert.equal(result.peakDb, -8);
  assert.ok(Math.abs(result.activeDb + 20) < 0.001);
  assert.deepEqual(result.ranges, [[2, 2.2], [2.8, 3]]);
  const gap = summarize(signal, 2, 3, [{ start: 0, end: 1 }]);
  assert.deepEqual(gap.ranges, []);
  assert.equal(gap.activeDb, null);
});

test('a silent stream or a single pop does not trigger music ducking', () => {
  const rms = frames(-Infinity, 40);
  const silent = summarize(levels(rms), 0, 1, []);
  assert.deepEqual([silent.activeDb, silent.peakDb, silent.noiseDb, silent.ranges], [null, null, null, []]);
  rms[8] = -1;
  const click = summarize(levels(rms), 0, 1, []);
  assert.deepEqual([click.activeDb, click.peakDb, click.ranges], [null, -1, []]);
  rms.fill(-24, 20, 35);
  const speech = summarize(levels(rms), 0, 1, []);
  assert.ok(Math.abs(speech.activeDb + 24) < 0.001);
  assert.equal(speech.peakDb, -1, 'peak safety still accounts for the click');
});

test('an aborted request never starts decoding', async () => {
  class HttpError extends Error { constructor(status) { super(); this.status = status; } }
  await assert.rejects(measure('unused', 1, 0, 1, AbortSignal.abort(), HttpError), { status: 499 });
});
