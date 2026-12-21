// @ts-check
// Built from ../rust/waveform.rs. One stateless SIMD instance per JS isolate.
// No callback or await while the scratch memory holds the caller's samples.
import { readFileSync } from 'node:fs';

const WINDOW = 400; // 200 mono samples, signed little-endian
const WINDOWS = 160;

/** @typedef {{memory: WebAssembly.Memory, input_ptr: () => number, output_ptr: () => number, peaks: (n: number) => void}} Kernel */
function load() {
  const bytes = readFileSync(new URL('waveform.wasm', import.meta.url));
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
  const kernel = /** @type {Kernel} */ (/** @type {unknown} */ (instance.exports));
  const input = new Uint8Array(kernel.memory.buffer, kernel.input_ptr(), WINDOWS * WINDOW);
  const output = new Uint16Array(kernel.memory.buffer, kernel.output_ptr(), WINDOWS);
  return { input, output, peaks: kernel.peaks };
}

/** @type {ReturnType<typeof load> | null | undefined} */
let shared;

/** @param {number} rate @param {number} hz */
export function simdPeakCounter(rate, hz) {
  // The 24 kHz overview uses three consecutive 200-sample SIMD blocks per peak.
  // A detail window can be shorter than a single block and uses the scalar path.
  const blocks = rate / hz * 2 / WINDOW;
  if (!Number.isSafeInteger(blocks) || blocks < 1) return null;
  if (shared === undefined) {
    try { shared = load(); } catch { shared = null; } // e.g. a Node runtime without WASM SIMD
  }
  if (!shared) return null;
  const { input, output, peaks } = shared;
  const tail = new Uint8Array(WINDOW);
  /** @type {number[]} */
  const result = [];
  let bytes = 0, kept = 0, peak = 0, count = 0;
  const emit = () => {
    result.push(Math.round((peak / 32768) * 100000) / 100000);
    peak = count = 0;
  };
  const consume = (/** @type {number} */ windows) => {
    peaks(windows);
    for (let i = 0; i < windows; i++) {
      peak = Math.max(peak, output[i]);
      if (++count === blocks) emit();
    }
  };
  return {
    add(/** @type {Buffer} */ piece) {
      bytes += piece.length;
      let at = 0;
      if (kept) {
        const n = Math.min(piece.length, WINDOW - kept);
        tail.set(piece.subarray(0, n), kept);
        kept += n;
        if (kept < WINDOW) return;
        input.set(tail);
        consume(1);
        kept = 0;
        at = n;
      }
      while (at + WINDOW <= piece.length) {
        const n = Math.min(WINDOWS, Math.floor((piece.length - at) / WINDOW));
        input.set(piece.subarray(at, at + n * WINDOW));
        consume(n);
        at += n * WINDOW;
      }
      if (at < piece.length) {
        tail.set(piece.subarray(at));
        kept = piece.length - at;
      }
    },
    done() {
      // The final unmatched byte of a truncated s16le stream has no sample.
      if (kept >= 2) {
        tail.fill(0, kept - kept % 2);
        input.set(tail);
        consume(1);
        kept = 0;
      }
      if (count) emit();
      return { duration: Math.floor(bytes / 2) / rate, peaks: result, peakMs: 1000 / hz };
    },
  };
}
