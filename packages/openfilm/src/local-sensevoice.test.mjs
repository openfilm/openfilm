import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coefficients, dictateSenseVoice, senseFeatures, senseText, speechParts } from './local-sensevoice.mjs';

test('SenseVoice reads normalization from the pinned ONNX export and rejects missing or malformed lists', () => {
  const values = Array(560).fill(-3.123);
  const csv = values.join(',');
  const entry = Buffer.concat([
    Buffer.from('\x0a\x08neg_mean\x12'),
    Buffer.from([128 | (csv.length & 127), csv.length >> 7]),
    Buffer.from(csv + 'unrelated metadata'),
  ]);
  assert.deepEqual(coefficients(entry, 'neg_mean'), values);
  assert.throws(() => coefficients(entry, 'inv_stddev'), /metadata/);
  assert.throws(() => coefficients(entry.subarray(0, 36), 'neg_mean'), /metadata/);
});

test('16 kHz filter bank matches a direct 512-point DFT of a single impulse, with normalized edge padding', () => {
  const audio = new Float32Array(400);
  audio[80] = 0.5;
  const mean = Array(560).fill(-5), inv = Array(560).fill(0.5);
  const x = senseFeatures(audio, mean, inv);
  assert.equal(x.length, 560);
  for (const [band, energy] of [[0, 10.503559], [23, 15.679702], [53, 19.148523], [79, 21.05681]]) {
    for (let j = 0; j < 7; j++) assert.ok(Math.abs(x[80 * j + band] - (energy - 5) * 0.5) < 0.00001);
  }
  assert.equal(senseFeatures(new Float32Array(399), mean, inv).length, 0);
  assert.equal(senseFeatures(new Float32Array(400 + 6 * 160), mean, inv).length, 2 * 560);
});

test('CTC preserves repeats separated by blanks, spacing, and punctuation while removing control tokens', () => {
  const tokens = ['<unk>', '<|zh|>', '<|Speech|>', '<|withitn|>', '剪', '▁Open', 'Film', '。', '<|nospeech|>', '<|BGM|>'];
  const decode = (...ids) => {
    const scores = new Float32Array(ids.length * tokens.length);
    ids.forEach((id, frame) => { scores[frame * tokens.length + id] = 1; });
    return senseText(scores, tokens);
  };
  assert.equal(decode(1, 2, 3, 4, 4, 0, 4, 5, 6, 6, 7), '剪剪 OpenFilm。');
  assert.equal(decode(1, 8, 4), '');
  assert.equal(decode(1, 9, 4), '');
  assert.equal(decode(1, 2, 4, 9, 4), '剪剪');
  assert.throws(() => senseText(new Float32Array(1), tokens), /vocabulary/);
});

test('silent recordings never load any model; a pause splits languages without clipping speech', async () => {
  const audio = new Float32Array(3 * 16000);
  assert.equal(await dictateSenseVoice(audio), '');
  audio.fill(0.1, 0, 16000);
  audio.fill(-0.25, 32000);
  const parts = speechParts(audio);
  assert.equal(parts.length, 2);
  assert.equal(parts[0][0], audio[0]);
  assert.equal(parts[0].at(-1), 0);
  assert.equal(parts[1][0], 0);
  assert.equal(parts[1].at(-1), audio.at(-1));
});

test('a minute of continuous speech splits near the quietest gap with bounded inference and no dropped samples', () => {
  const audio = new Float32Array(60 * 16000).fill(0.1);
  audio.fill(0, 21 * 16000, 21 * 16000 + 3200);
  const parts = speechParts(audio);
  assert.equal(parts.length, 3);
  assert.ok(parts[0].length > 21 * 16000 && parts[0].length < 21 * 16000 + 3200);
  assert.ok(parts.every((p) => p.length <= 25 * 16000));
  assert.equal(parts.reduce((n, p) => n + p.length, 0), audio.length);
});
