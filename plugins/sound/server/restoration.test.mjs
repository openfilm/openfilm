import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRestorer } from './restoration.mjs';

const RATE = 48_000;
const tone = (hz, t) => Math.sin(2 * Math.PI * hz * t);
const signal = (fn, seconds = 1) => Float32Array.from({ length: RATE * seconds }, (_, i) => fn(i / RATE));
const rms = (x) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const error = (x, y) => rms(x.map((v, i) => v - y[i]));
const interval = (x, start, end) => x.subarray(Math.round(start * RATE), Math.round(end * RATE));
const db = (ratio) => 20 * Math.log10(ratio);
function processMono(source, options) {
  const result = source.slice();
  createRestorer(options).process(result, result);
  return result;
}

/** Measure one tone over the second half, after the detector has settled. */
function amplitude(x, hz) {
  let sine = 0, cosine = 0;
  for (let i = RATE / 2; i < RATE; i++) {
    const angle = 2 * Math.PI * hz * i / RATE;
    sine += x[i] * Math.sin(angle);
    cosine += x[i] * Math.cos(angle);
  }
  return Math.hypot(sine, cosine) * 4 / RATE;
}

test('bypass is bit exact, including samples outside full scale and signed zero', () => {
  const left = new Float32Array([0, -0, 1.1, -1.2, 0.3, -0.8]), right = left.slice().reverse();
  const before = [left.slice(), right.slice()];
  createRestorer({ wind: 0, declip: 0, room: 0 }).process(left, right);
  createRestorer({ wind: NaN, declip: -1, room: Infinity }).process(left, right);
  assert.deepEqual([left, right], before);
});

test('declip reconstructs both signs at full scale or after gain reduction, changing only lost samples', () => {
  for (const rail of [1, 0.45]) {
    const original = signal(t => rail * 1.35 * tone(440, t));
    const clipped = original.map(v => Math.max(-rail, Math.min(rail, v)));
    const restored = processMono(clipped, { declip: 1 });
    const half = processMono(clipped, { declip: 0.5 });
    const change = db(error(original, restored) / error(original, clipped));
    assert.ok(change < -20, `reconstruction error improved by ${-change} dB`);
    assert.ok(restored.every((v, i) => original[i] !== clipped[i] || v === clipped[i]));
    assert.ok(restored.every((v, i) => Math.abs((v + clipped[i]) / 2 - half[i]) < 1e-6));
  }
});

test('declip leaves a clean channel, hard square edges and a sustained overload alone', () => {
  const left = signal(t => Math.max(-1, Math.min(1, 1.25 * tone(330, t))));
  const right = signal(t => t < 0.3 ? Math.sign(tone(800, t)) : t < 0.65 ? 1 : 0.99 * tone(180, t));
  const before = right.slice();
  createRestorer({ declip: 1 }).process(left, right);
  assert.deepEqual(right, before);
  assert.ok(left.some(v => v > 1.2));
  assert.ok(left.every(v => Math.abs(v) <= 1.5));
});

test('wind rejection is progressive, preserves the voice band and ignores clean low voices', () => {
  const voice = signal(t => 0.2 * tone(120, t) + 0.06 * tone(1200, t));
  const clean = processMono(voice, { wind: 1 });
  assert.ok(error(clean, voice) < 0.0005);
  const gust = signal(t => 0.2 * tone(34, t) + 0.16 * tone(180, t) + 0.08 * tone(1200, t));
  let last = Infinity;
  for (const wind of [0.3, 0.6, 0.9, 1]) {
    const y = processMono(gust, { wind });
    const low = amplitude(y, 34);
    assert.ok(low < last, `34 Hz amplitude ${low} at strength ${wind}`);
    last = low;
    assert.ok(Math.abs(db(amplitude(y, 180) / 0.16)) < 1);
    assert.ok(Math.abs(db(amplitude(y, 1200) / 0.08)) < 0.1);
  }
  assert.ok(db(last / 0.2) < -17);
});

test('late room decay falls gently while direct sound and the next quieter word survive', () => {
  const source = signal(t => {
    const direct = 0.2 * tone(210, t) + 0.08 * tone(830, t) + 0.05 * tone(3800, t);
    return direct * (t < 0.2 ? 1 : t < 0.75 ? Math.exp(-13 * (t - 0.2)) : 0.1);
  });
  const result = processMono(source, { room: 1 });
  const change = (a, b) => db(rms(interval(result, a, b)) / rms(interval(source, a, b)));
  assert.ok(Math.abs(change(0, 0.2)) < 0.1);
  assert.ok(change(0.4, 0.6) < -5 && change(0.4, 0.6) > -8, 'the tail is softened, never hard-gated');
  assert.ok(Math.abs(change(0.75, 0.8)) < 0.5, 'a new onset opens the bands quickly');
  assert.ok(Math.abs(change(0.8, 1)) < 0.1);
});

test('filter memory and stereo linking are preserved across arbitrary block boundaries', () => {
  const input = signal(t => (0.42 * tone(38, t) + 0.22 * tone(290, t)) * Math.min(1, Math.exp(-9 * (t - 0.93))), 1.5);
  const options = { wind: 0.87, room: 0.75, declip: 1 };
  const whole = processMono(input, options);
  const left = input.slice(), right = left.map(v => -v);
  const restorer = createRestorer(options);
  let at = 0;
  for (const size of [128, 0, 3489, 41005, 5000, left.length]) {
    restorer.process(left.subarray(at, at + size), right.subarray(at, at + size));
    at += size;
  }
  assert.deepEqual(left, whole);
  assert.ok(left.every((v, i) => Number.isFinite(v) && v === -right[i]));
  const silence = signal(() => 0);
  restorer.process(silence, silence);
  assert.ok(rms(interval(silence, 0.5, 1)) < 1e-10, 'the filters settle without a residual tone');
});
