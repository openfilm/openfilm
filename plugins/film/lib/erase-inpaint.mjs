// @ts-check
/** Fill the remaining holes in one background plate, locally. No project page sees the pixels. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { visionModel, visionModelStatus } from 'openfilm/kernel/vision-assets';

const model = 'lama.onnx';
const side = 512, pixels = side * side;

/** @param {string} file @param {Uint8Array<ArrayBuffer>} rgb @param {Uint8Array} mask */
async function fill(file, rgb, mask) {
  // Use the kernel's existing WASM runtime. One worker owns the session and its entire WASM heap.
  const ort = createRequire(import.meta.resolve('openfilm/kernel/vision-assets'))('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const session = await ort.InferenceSession.create(readFileSync(file), { executionProviders: ['wasm'], logSeverityLevel: 3 });
  try {
    // LaMa reads planar RGB in [0,1], with black holes marked by a separate binary plane.
    const input = new Float32Array(3 * pixels), holes = new Float32Array(pixels);
    for (let i = 0; i < pixels; i++) {
      if (mask[i]) holes[i] = 1;
      else for (let c = 0; c < 3; c++) input[c * pixels + i] = rgb[3 * i + c] / 255;
    }
    const result = await session.run({
      image: new ort.Tensor('float32', input, [1, 3, side, side]),
      mask: new ort.Tensor('float32', holes, [1, 1, side, side]),
    });
    const data = result[session.outputNames[0]].data;
    if (data.length !== rgb.length) throw new Error('Unexpected background size.');
    // The pinned graph returns planar floats in [0,255]. Keep known pixels byte-exact.
    for (let i = 0; i < pixels; i++) if (mask[i]) for (let c = 0; c < 3; c++) {
      const v = data[c * pixels + i];
      if (!Number.isFinite(v)) throw new Error('Invalid background pixel.');
      rgb[3 * i + c] = Math.max(0, Math.min(255, Math.round(v)));
    }
    return rgb;
  } finally { await session.release(); }
}

if (parentPort && workerData?.task === 'film-erase-inpaint') {
  const rgb = await fill(workerData.file, workerData.rgb, workerData.mask);
  parentPort.postMessage(rgb, [rgb.buffer]);
}

/**
 * @param {Uint8Array} rgb Interleaved RGB, 512 × 512.
 * @param {Uint8Array} mask One byte per pixel, 255 to fill and 0 to keep.
 * @param {{signal?: AbortSignal, progress?: (state: {bytes: number, received: number}) => void}} options
 * @returns {Promise<Uint8Array>}
 */
export async function inpaintBackground(rgb, mask, { signal = new AbortController().signal, progress } = {}) {
  signal.throwIfAborted();
  if (!(rgb instanceof Uint8Array) || rgb.length !== 3 * pixels || !(mask instanceof Uint8Array) || mask.length !== pixels)
    throw new Error('Expected a 512 × 512 RGB background and matching byte mask.');
  if (!mask.some(Boolean)) return Uint8Array.from(rgb);

  const report = () => {
    const state = visionModelStatus()[model];
    progress?.({ bytes: state.bytes, received: state.ready ? state.bytes : state.received ?? 0 });
  };
  if (progress) report();
  signal.throwIfAborted();
  // The store and other jobs may be waiting on the same verified transfer. Cancel only our wait.
  let stop = () => {};
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  /** @type {Promise<never>} */
  const interrupted = new Promise((_, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    if (progress) timer = setInterval(() => {
      try { report(); } catch (error) { reject(error); }
    }, 400);
  });
  try {
    const file = await Promise.race([visionModel(model), interrupted]).finally(() => clearInterval(timer));
    progress?.({ bytes: 0, received: 0 });
    signal.throwIfAborted();
    // Copy just the two views: a frame may alias a larger decode buffer the caller still owns.
    const image = Uint8Array.from(rgb), holes = Uint8Array.from(mask);
    const job = new Worker(new URL(import.meta.url), {
      workerData: { task: 'film-erase-inpaint', file, rgb: image, mask: holes },
      transferList: [image.buffer, holes.buffer], execArgv: [],
    });
    /** @type {Promise<Uint8Array>} */
    const result = new Promise((resolve, reject) => {
      job.once('message', resolve);
      job.once('error', reject);
      job.once('exit', code => reject(new Error(`Background worker exited before returning an image (${code}).`)));
    });
    try { return await Promise.race([result, interrupted]); }
    finally { await job.terminate(); }
  } finally { signal.removeEventListener('abort', stop); }
}
