// @ts-check
// The single-file build uses a browser-worker environment check. Keep its marker, WASM
// memory, and all per-recording recurrent states in this private Node worker.
import { parentPort, workerData } from 'node:worker_threads';
import { createRestorer } from './restoration.mjs';

async function neuralModel() {
  const { Rnnoise } = await import('@shiguredo/rnnoise-wasm');
  Object.defineProperty(globalThis, 'WorkerGlobalScope', { value: globalThis, configurable: true });
  try { return await Rnnoise.load(); }
  finally { Reflect.deleteProperty(globalThis, 'WorkerGlobalScope'); }
}
const { channels, settings, preview } = workerData;
const { wind, room, declip, denoise } = settings;
const restore = createRestorer({ wind: wind / 100, room: room / 100, declip: declip / 100 });
// The preview needs the neural output even at zero so the slider can move instantly.
const model = preview || denoise > 0 ? await neuralModel() : null;
const states = model ? Array.from({ length: channels }, () => model.createDenoiseState()) : [];
const frame = model?.frameSize ?? 0;
// This version of RNNoise looks ahead two 10 ms frames. Save the unprocessed input
// for those frames, drop the initial latency once and flush the end with silence.
const delay = frame * 2;
const pcm = new Float32Array(frame);
let dryTail = new Float32Array(0), baseTail = new Float32Array(0);
const port = parentPort;
if (!port) throw new Error('Expected a repair worker');

port.on('message', (/** @type {{ input: Float32Array<ArrayBuffer>, last: boolean }} */ { input, last }) => {
  const n = input.length / channels;
  const left = new Float32Array(n), right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = input[i * channels];
    right[i] = input[i * channels + channels - 1];
  }
  if (n) restore.process(left, right);
  if (!model) {
    for (let i = 0; i < n; i++) {
      input[i * channels] = left[i];
      if (channels === 2) input[2 * i + 1] = right[i];
    }
    port.postMessage({ wet: input }, [input.buffer]);
    return;
  }
  const raw = new Float32Array(input.length + dryTail.length);
  const base = new Float32Array(raw.length);
  raw.set(dryTail);
  raw.set(input, dryTail.length);
  base.set(baseTail);
  for (let i = 0, j = baseTail.length; i < n; i++) {
    base[j++] = left[i];
    if (channels === 2) base[j++] = right[i];
  }
  const count = last ? raw.length : raw.length - delay * channels;
  const wet = new Float32Array(count);
  const skip = delay - dryTail.length / channels;
  for (let ch = 0; ch < channels; ch++) {
    const samples = ch ? right : left;
    for (let p = 0; p < n + (last ? delay : 0); p += frame) {
      for (let i = 0; i < frame; i++) pcm[i] = (samples[p + i] ?? 0) * 32768;
      states[ch].processFrame(pcm);
      const start = p - skip;
      if (start < 0) continue;
      for (let i = 0; i < frame && start + i < count / channels; i++) {
        const j = (start + i) * channels + ch;
        const value = pcm[i] / 32768;
        wet[j] = preview ? value : base[j] + (value - base[j]) * denoise / 100;
      }
    }
  }
  dryTail = raw.slice(count);
  baseTail = base.slice(count);
  if (last) for (const state of states) state.destroy();
  if (preview) {
    const original = raw.subarray(0, count), restored = base.subarray(0, count);
    port.postMessage({ raw: original, base: restored, wet }, [raw.buffer, base.buffer, wet.buffer]);
  } else port.postMessage({ wet }, [wet.buffer]);
});
port.postMessage('ready');
