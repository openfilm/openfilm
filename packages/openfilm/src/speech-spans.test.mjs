import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinSpeech, speechSpans } from './speech-spans.mjs';

const frames = (...parts) => parts.flatMap(([n, v]) => Array(n).fill(v));

test('speech begins where it is sure, goes on through breaths, and ends once it has been away', () => {
  const how = { frame: 0.01 };
  assert.deepEqual(speechSpans(frames([50, 0], [30, 0.5], [100, 0.9], [20, 0.1], [40, 0.4], [60, 0]), how), [[0.8, 2.4]]);
  assert.deepEqual(speechSpans(frames([10, 0.9], [31, 0], [10, 0.9]), how), [[0, 0.1], [0.41, 0.51]]);
  assert.deepEqual(speechSpans(frames([100, 0.5]), how), [], 'never sure');
  /* a part of a file, half a second of it listened to beforehand */
  assert.deepEqual(speechSpans(frames([100, 0.9]), { frame: 0.01, from: 30, lead: 0.5 }), [[30, 30.5]]);
});

test('parts of a recording are one list: what meets is one stretch, and what is too short to be speech is none', () => {
  assert.deepEqual(joinSpeech([[30, 31], [28, 29.9], [40, 40.1], [50, 51]]), [[28, 31], [50, 51]]);
});
