import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bus, CEILING_DB, RATE, clipChain, dbGain, defineProcessor, limiterLatency, packChain, rampVoiceClean, unpackChain } from './sound-engine.mjs';

/** A deterministic stereo sound of `seconds`: a tone at `level`, and every second a short bang at `bang` (0: none). */
function sound(seconds, level, bang = 0) {
  const n = Math.round(seconds * RATE), l = new Float32Array(n), r = new Float32Array(n);
  let s = 7;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const t = i / RATE;
    l[i] = level * Math.sin(2 * Math.PI * 220 * t) + (i % RATE < 240 ? bang * Math.sin(2 * Math.PI * 900 * t) : 0) + 0.01 * (s / 2 ** 32 - 0.5);
    r[i] = 0.8 * l[i];
  }
  return [l, r];
}

/** `l`, `r` through a bus in blocks of `block` frames, `latency` frames of silence after; what came out, from its start. */
function through(bus, [l, r], block) {
  const n = l.length + bus.latency;
  const inL = new Float32Array(n), inR = new Float32Array(n), outL = new Float32Array(n), outR = new Float32Array(n);
  inL.set(l);
  inR.set(r);
  for (let i = 0; i < n; i += block) {
    const e = Math.min(n, i + block);
    bus.process(inL.subarray(i, e), inR.subarray(i, e), outL.subarray(i, e), outR.subarray(i, e));
  }
  return [outL.subarray(bus.latency), outR.subarray(bus.latency)];
}

const peak = (/** @type {Float32Array[]} */ chs) => chs.reduce((m, c) => c.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);
const same = (/** @type {Float32Array} */ a, /** @type {Float32Array} */ b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

test('under the ceiling the bus gives the sound it was given, sample for sample, `latency` frames later', () => {
  const quiet = sound(3, 0.5);
  const [l, r] = through(new Bus(), quiet, 128);
  assert.ok(same(l, quiet[0]) && same(r, quiet[1]));
  assert.equal(new Bus().latency, limiterLatency(), 'what the preview allows for is what the bus delays');
  assert.equal(limiterLatency(), 150, '3 ms ahead and the true-peak filter\'s 6 frames');
});

test('the limiter keeps every sample under the ceiling, and what is far from a peak is not touched', () => {
  const loud = sound(4, 0.5, 1.2);
  const [l, r] = through(new Bus(), loud, 4096);
  assert.ok(peak(loud) > 1.5, 'the bangs pass full scale');
  assert.ok(peak([l, r]) <= dbGain(CEILING_DB), `peak ${20 * Math.log10(peak([l, r]))} dBFS`);
  /* half a second after a bang the gain is back at 1: the samples are the ones given */
  for (const i of [RATE / 2, RATE + RATE / 2, 3 * RATE + RATE / 2]) assert.equal(l[i], loud[0][i]);
});

test('the peaks between samples are caught too: a tone whose samples are under the ceiling, its true peak over it', () => {
  /* a quarter of the rate, 45° off: every sample at 0.707 of a true peak at full scale (3 dB more) */
  const n = RATE, l = new Float32Array(n);
  for (let i = 0; i < n; i++) l[i] = Math.sin(Math.PI / 2 * i + Math.PI / 4);
  assert.ok(peak([l]) < dbGain(CEILING_DB));
  const [out] = through(new Bus(), [l, l], 128);
  /* turned down by about the 2 dB the true peak is over the ceiling, not left as it is */
  assert.ok(peak([out.subarray(RATE / 10)]) < 0.707 * dbGain(CEILING_DB) * 1.01, `sample peak ${peak([out])}`);
});

test('the same samples in blocks of any length', () => {
  const loud = sound(2, 0.6, 1);
  const [a] = through(new Bus(), loud, 128);
  for (const block of [1, 127, 4096, loud[0].length + 500]) assert.ok(same(through(new Bus(), loud, block)[0], a), `blocks of ${block}`);
});

test('a held gain skips only ramps that the full lookahead would leave unchanged', () => {
  const input = sound(1, 1.1);
  // Alternating peaks bring in a stronger requirement, then let it expire during release.
  for (const channel of input) for (let i = 0; i < channel.length; i++) {
    channel[i] *= [0.1, 1.25, 0.8, 2, 0.15][Math.floor(i / 1700) % 5];
  }
  for (const rate of [44100, 48000, 96000]) {
    const bus = new Bus({ rate });
    const actual = through(bus, input, 128);
    bus.reset();
    const limiter = bus.limiter;
    const frame = limiter.frame.bind(limiter);
    limiter.frame = (...args) => {
      limiter.minimum = -Infinity; // always walk the ramps when a peak is in range
      frame(...args);
    };
    const reference = through(bus, input, 4096);
    assert.ok(actual.every((ch, i) => same(ch, reference[i])), `${rate} Hz`);
  }
});

test('started a second before a point, with the second before fed first, it gives from there what it gives from the start', () => {
  const loud = sound(5, 0.6, 1.4);
  const whole = through(new Bus(), loud, 128);
  /* from 2.0003 s, just after a bang: the limiter is holding and letting go there */
  for (const at of [Math.round(2.0003 * RATE), Math.round(3.5 * RATE)]) {
    const from = at - RATE;
    const part = through(new Bus(), [loud[0].subarray(from), loud[1].subarray(from)], 128);
    assert.ok(same(part[0].subarray(RATE), whole[0].subarray(at)) && same(part[1].subarray(RATE), whole[1].subarray(at)), `from ${at / RATE} s`);
  }
});

test('the bus turns the mix by its gain before the limiter; a change of gain ramps over the frames asked', () => {
  const quiet = sound(1, 0.2);
  const [l] = through(new Bus({ gainDb: 6 }), quiet, 128);
  const g = dbGain(6);
  assert.equal(l[1000], Math.fround(quiet[0][1000] * g));
  const bus = new Bus();
  bus.setGain(-6, 480);
  const [m] = through(bus, quiet, 128);
  assert.equal(m[0], Math.fround(quiet[0][0] * (1 + (dbGain(-6) - 1) / 480)), 'the first frame a step of the way');
  assert.equal(m[1000], Math.fround(quiet[0][1000] * dbGain(-6)), 'there after 480 frames');
});

test('a clip\'s chain: none is null; processors run in order, by name; one not defined is an error', () => {
  assert.equal(clipChain(undefined), null);
  assert.equal(clipChain([]), null);
  defineProcessor('test-times', (step) => ({
    process(inL, inR, outL, outR) { for (let i = 0; i < inL.length; i++) { outL[i] = inL[i] * Number(step.by); outR[i] = inR[i] * Number(step.by); } },
  }));
  defineProcessor('test-plus', (step) => ({
    process(inL, inR, outL, outR) { for (let i = 0; i < inL.length; i++) { outL[i] = inL[i] + Number(step.add); outR[i] = inR[i] + Number(step.add); } },
  }));
  const chain = clipChain([{ name: 'test-times', by: 2 }, { name: 'test-plus', add: 1 }]);
  const l = Float32Array.of(1, 2), r = Float32Array.of(3, 4), outL = new Float32Array(2), outR = new Float32Array(2);
  chain?.process(l, r, outL, outR);
  assert.deepEqual([...outL, ...outR], [3, 5, 7, 9]);
  assert.throws(() => clipChain([{ name: 'test-none' }]), /no sound processor named "test-none"/);
});

/** The cleanup insert alone, before gain and the bus. Share the two input buffers for mono. */
function cleanVoice(amount, left, right = left, { block = 128, rate = RATE, inPlace = false } = {}) {
  const chain = clipChain([{ name: 'voice-clean', amount }], rate);
  const l = inPlace ? left : new Float32Array(left.length), r = inPlace ? right : new Float32Array(right.length);
  for (let i = 0; i < left.length; i += block) {
    const end = i + block;
    chain.process(left.subarray(i, end), right.subarray(i, end), l.subarray(i, end), r.subarray(i, end));
  }
  return [l, r];
}

const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t);
const rms = (channel) => Math.sqrt(channel.reduce((sum, x) => sum + x * x, 0) / channel.length);

test('voice cleanup clamps its strength, bypasses invalid settings and blends the processed signal with the original', () => {
  const [l, r] = sound(0.25, 0.2);
  for (const strength of [0, -2, undefined, NaN, Infinity, '1']) {
    const [a, b] = cleanVoice(strength, l, r);
    assert.ok(same(a, l) && same(b, r), String(strength));
  }
  const [wet] = cleanVoice(1, l, r), [partial] = cleanVoice(0.4, l, r);
  assert.ok(!same(wet, l));
  assert.ok(same(cleanVoice(2, l, r)[0], wet));
  for (let i = 0; i < l.length; i++) assert.ok(Math.abs(partial[i] - (0.6 * l[i] + 0.4 * wet[i])) < 1e-7);
});

test('voice cleanup suppresses low rumble and retains the level of a voiced harmonic signal', () => {
  for (const rate of [44100, RATE, 96000]) {
    const rumble = Float32Array.from({ length: rate }, (_, i) => 0.2 * sine(25, i / rate));
    const voice = Float32Array.from({ length: rate }, (_, i) =>
      0.12 * sine(180, i / rate) + 0.07 * sine(540, i / rate) + 0.03 * sine(1980, i / rate));
    const retained = (input) => {
      const [out] = cleanVoice(1, input, input, { rate });
      return rms(out.subarray(rate / 2)) / rms(input.subarray(rate / 2));
    };
    assert.ok(retained(rumble) < 0.15, `rumble at ${rate} Hz`);
    const ratio = retained(voice);
    assert.ok(ratio > 0.96 && ratio < 1.02, `voice at ${rate} Hz, ratio ${ratio}`);
  }
});

test('voice cleanup lowers quiet sound between phrases without hard muting or suppressing the next phrase', () => {
  const input = Float32Array.from({ length: RATE * 2 }, (_, i) => {
    const t = i / RATE;
    return 0.001 * sine(1200, t) + (t < 0.5 || t >= 1.5 ? 0.15 * sine(320, t) : 0);
  });
  const [output] = cleanVoice(1, input);
  const ratio = (a, b) => rms(output.subarray(a * RATE, b * RATE)) / rms(input.subarray(a * RATE, b * RATE));
  assert.ok(ratio(0.2, 0.5) > 0.98);
  const pause = ratio(1, 1.4);
  assert.ok(pause > 0.1 && pause < 0.3, `quiet sound left at ${pause}`);
  assert.ok(ratio(1.52, 1.6) > 0.98);
  assert.equal(peak(cleanVoice(1, new Float32Array(512))), 0);
});

test('voice cleanup links the stereo detector, preserves opposite polarity and keeps a silent channel silent', () => {
  const l = Float32Array.from({ length: RATE }, (_, i) => 0.2 * sine(720, i / RATE));
  const r = l.map(v => -v / 256);
  const [a, b] = cleanVoice(1, l, r);
  assert.ok(rms(b) > 0.95 * rms(r), 'speech on the left also opens the right');
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] + b[i] * 256) < 1e-7);
  const [silent, other] = cleanVoice(1, new Float32Array(l.length), l);
  assert.equal(peak([silent]), 0);
  assert.ok(same(a, other));
});

test('voice cleanup carries state across worklet and export blocks, including in-place and mono buffers', () => {
  const [l, r] = sound(0.8, 0.1);
  l.fill(0, 3000, 22000);
  r.fill(0, 5000, 25000);
  const [a, b] = cleanVoice(0.75, l, r, { block: l.length });
  for (const block of [1, 127, 128, 4096]) {
    const [x, y] = cleanVoice(0.75, l.slice(), r.slice(), { block, inPlace: true });
    assert.ok(same(x, a) && same(y, b), `blocks of ${block}`);
  }
  const mono = l.slice();
  const [left, right] = cleanVoice(0.75, l);
  cleanVoice(0.75, mono, mono, { block: 4096, inPlace: true });
  assert.ok(same(left, right) && same(left, mono));
});


test('a warmed voice cleanup transfers to the worklet and preserves the other inserts during bypass', () => {
  const chain = clipChain([{ name: 'voice-clean', amount: 0.65 }, { name: 'channels', take: 'left' }]);
  const [l, r] = sound(0.1, 0.25);
  const render = (processor) => {
    const out = [new Float32Array(l.length), new Float32Array(r.length)];
    processor.process(l, r, out[0], out[1]);
    return out;
  };
  render(chain);
  const resumed = unpackChain(structuredClone(packChain(chain)));
  assert.deepEqual(render(resumed), render(chain));
  rampVoiceClean(resumed, 0);
  const [a, b] = render(resumed);
  assert.deepEqual(a, b);
  assert.deepEqual(a.subarray(960), l.subarray(960));
});
