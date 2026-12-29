// @ts-check
/**
 * SenseVoiceSmall INT8 (sherpa-onnx, 2024-07-17) for voice input on the same WASM runtime as Whisper.
 * This graph takes Kaldi features, not PCM. The model supplies its own normalization coefficients.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { RUNTIME, runtimeFolder, threads } from './local-asr.mjs';
import { modelFile } from './local-models.mjs';
import { fourier } from './sound-fourier.mjs';

const RATE = 16000, WINDOW = 400, HOP = 160, FFT = 512, BANDS = 80;
const STACK = 7, STRIDE = 6, DIM = STACK * BANDS;
const hamming = Float64Array.from({ length: WINDOW }, (_, i) => 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (WINDOW - 1)));
/* Position between adjacent triangular filter centers, from 20 Hz to Nyquist. */
const mel = (/** @type {number} */ hz) => Math.log1p(hz / 700);
const bins = Float64Array.from({ length: FFT / 2 }, (_, i) =>
  (BANDS + 1) * (mel(i * RATE / FFT) - mel(20)) / (mel(RATE / 2) - mel(20)));

/**
 * The ONNX web API doesn't expose metadata_props. Read the two StringStringEntryProto values of this
 * pinned export directly. Its key length is one byte and each list of 560 floats has a two-byte length.
 * @param {Buffer} model @param {'neg_mean' | 'inv_stddev'} key
 */
export function coefficients(model, key) {
  const tag = Buffer.from(`\x0a${String.fromCharCode(key.length)}${key}\x12`);
  const at = model.lastIndexOf(tag);
  const i = at + tag.length;
  if (at >= 0 && model[i] >= 128 && model[i + 1] < 128) {
    const size = (model[i] & 127) + 128 * model[i + 1];
    const values = model.toString('utf8', i + 2, i + 2 + size).split(',').map(Number);
    if (values.length === DIM && values.every(Number.isFinite)) return values;
  }
  throw new Error(`Invalid SenseVoiceSmall model metadata (${key}).`);
}

/**
 * 25 ms Hamming windows every 10 ms. Restore signed PCM scale, remove DC and pre-emphasize
 * before taking log filter-bank energies. Only complete windows count.
 * @param {Float32Array} audio @param {number[]} negMean @param {number[]} invStd
 */
export function senseFeatures(audio, negMean, invStd) {
  const count = Math.max(0, 1 + Math.floor((audio.length - WINDOW) / HOP));
  const bank = new Float32Array(count * BANDS);
  const fft = fourier(FFT), real = new Float64Array(FFT), imag = new Float64Array(FFT);
  for (let frame = 0; frame < count; frame++) {
    const start = frame * HOP;
    let dc = 0;
    for (let i = 0; i < WINDOW; i++) dc += audio[start + i];
    dc /= WINDOW;
    let previous = audio[start] - dc;
    for (let i = 0; i < WINDOW; i++) {
      const value = audio[start + i] - dc;
      real[i] = (value - 0.97 * previous) * 32768 * hamming[i];
      previous = value;
    }
    real.fill(0, WINDOW);
    imag.fill(0);
    fft.forward(real, imag);
    const row = bank.subarray(frame * BANDS, (frame + 1) * BANDS);
    for (let i = 1; i < FFT / 2; i++) {
      const power = real[i] ** 2 + imag[i] ** 2;
      const left = Math.floor(bins[i]), fraction = bins[i] - left;
      if (left > 0) row[left - 1] += power * (1 - fraction);
      if (left < BANDS) row[left] += power * fraction;
    }
    for (let i = 0; i < BANDS; i++) row[i] = Math.log(Math.max(2 ** -23, row[i]));
  }
  /* Stack seven frames around every sixth one, repeating the ends, then normalize by feature. */
  const frames = Math.ceil(count / STRIDE);
  const out = new Float32Array(frames * DIM);
  for (let i = 0; i < frames; i++) {
    for (let j = 0; j < STACK; j++) {
      const k = Math.max(0, Math.min(count - 1, i * STRIDE + j - 3));
      out.set(bank.subarray(k * BANDS, (k + 1) * BANDS), i * DIM + j * BANDS);
    }
    for (let j = 0; j < DIM; j++) out[i * DIM + j] = (out[i * DIM + j] + negMean[j]) * invStd[j];
  }
  return out;
}

/**
 * Greedy CTC. Collapse identical runs before removing blanks (0) and the model's event and language tags.
 * A non-speech event by itself can still produce plausible words.
 * @param {Float32Array} scores @param {string[]} tokens
 */
export function senseText(scores, tokens) {
  const width = tokens.length;
  if (!width || scores.length % width) throw new Error('Invalid SenseVoiceSmall vocabulary.');
  let previous = -1;
  const pieces = [];
  for (let i = 0; i < scores.length; i += width) {
    let best = 0;
    for (let j = 1; j < width; j++) if (scores[i + j] > scores[i + best]) best = j;
    if (best && best !== previous) pieces.push(tokens[best]);
    previous = best;
  }
  if (pieces.includes('<|nospeech|>') || (pieces.includes('<|BGM|>') && !pieces.includes('<|Speech|>'))) return '';
  return pieces.filter((s) => !/^<.+>$/.test(s)).join('').replaceAll('▁', ' ').trim();
}

/**
 * Split on sustained quiet so language detection restarts after a pause. Keep 120 ms around the speech.
 * For uninterrupted dictation, bound attention and logits by cutting at the quietest 160 ms between
 * 19 and 24 seconds, leaving at least a second for the final part.
 * @param {Float32Array} audio
 */
export function speechParts(audio) {
  /** @type {Float32Array[]} */
  const parts = [];
  const add = (/** @type {number} */ start, /** @type {number} */ end) => {
    while (end - start > 25 * RATE) {
      let quietest = Infinity;
      const half = 8 * HOP;
      let best = start + 22 * RATE;
      for (let cut = start + 19 * RATE; cut <= start + 24 * RATE; cut += 2 * HOP) {
        let energy = 0;
        for (let i = cut - half; i < cut + half; i++) energy += audio[i] ** 2;
        if (energy < quietest) { best = cut; quietest = energy; }
      }
      parts.push(audio.subarray(start, best));
      start = best;
    }
    if (end - start >= WINDOW) parts.push(audio.subarray(start, end));
  };
  const pad = 12 * HOP;
  let start = -1, last = 0;
  for (let i = 0; i < audio.length; i += 2 * HOP) {
    let energy = 0;
    for (const sample of audio.subarray(i, i + 2 * HOP)) energy += sample * sample;
    if (energy >= 2 * HOP * 0.001 ** 2) {
      if (start < 0) start = Math.max(0, i - pad);
      last = i + 2 * HOP;
    } else if (start >= 0 && i - last >= 55 * HOP) {
      add(start, last + pad);
      start = -1;
    }
  }
  if (start >= 0) add(start, Math.min(audio.length, last + pad));
  return parts;
}

/**
 * The model kept loaded for one sentence after another (voice input; local-run.mjs `listen`): each recording's text,
 * 16 kHz mono in [-1, 1], in the language it finds.
 * @returns {Promise<(audio: Float32Array) => Promise<string>>}
 */
export async function listener() {
  const ort = await import(pathToFileURL(modelFile(RUNTIME)).href);
  ort.env.wasm.wasmPaths = runtimeFolder();
  ort.env.wasm.numThreads = threads();
  const tokens = readFileSync(modelFile('models/sensevoice-small/tokens.txt'), 'utf8').trimEnd().split(/\r?\n/)
    .map((line) => line.slice(0, line.lastIndexOf(' ')));
  const model = readFileSync(modelFile('models/sensevoice-small/model.int8.onnx'));
  const mean = coefficients(model, 'neg_mean'), inv = coefficients(model, 'inv_stddev');
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], logSeverityLevel: 3 });
  const int = (/** @type {number} */ n) => new ort.Tensor('int32', Int32Array.of(n), [1]);
  return async (audio) => {
    let text = '';
    for (const part of speechParts(audio)) {
      const features = senseFeatures(part, mean, inv);
      const { logits } = await session.run({
        x: new ort.Tensor('float32', features, [1, features.length / DIM, DIM]),
        x_length: int(features.length / DIM), language: int(0), text_norm: int(14), // auto language, inverse text normalization
      });
      const next = senseText(logits.data, tokens);
      logits.dispose();
      if (next && text && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}。！？、，]$/u.test(text)) text += ' ';
      text += next;
    }
    return text;
  };
}
