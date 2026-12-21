// @ts-check
import { readFileSync } from 'node:fs';

const MAX = 120_000;
/** @typedef {{memory:WebAssembly.Memory, input_ptr:()=>number, order:(n:number)=>number}} Kernel */
/** @type {Kernel | undefined | null} */
let kernel;

/** A private WASM workspace shared by index builds in this isolate. Never retain a view into it.
 * @param {readonly {pts:number}[]} samples */
export function indexedOrder(samples) {
  const n = samples.length;
  if (!n || n > MAX) return null;
  if (kernel === undefined) {
    try {
      const module = new WebAssembly.Module(readFileSync(new URL('video-index.wasm', import.meta.url)));
      kernel = /** @type {Kernel} */ (/** @type {unknown} */ (new WebAssembly.Instance(module).exports));
    } catch { kernel = null; }
  }
  if (!kernel) return null;
  const times = new Float64Array(kernel.memory.buffer, kernel.input_ptr(), n);
  for (let i = 0; i < n; i++) {
    const t = samples[i].pts;
    if (t < 0 || !Number.isSafeInteger(t)) return null;
    times[i] = t;
  }
  const start = kernel.order(n);
  return new Uint32Array(kernel.memory.buffer, start, n).slice();
}

/** Decode order is already correct for most proxies. Keep that case linear and allocation-light.
 * @param {readonly {pts:number}[]} samples */
export function presentationOrder(samples) {
  let i = 1;
  while (i < samples.length && samples[i].pts >= samples[i - 1].pts) i++;
  const reordered = i < samples.length;
  if (reordered && samples.length >= 1024) {
    const order = indexedOrder(samples);
    if (order) return order;
  }
  const order = new Uint32Array(samples.length);
  for (let j = 0; j < order.length; j++) order[j] = j;
  return reordered ? order.sort((a, b) => samples[a].pts - samples[b].pts) : order;
}
