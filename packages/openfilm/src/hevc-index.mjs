// @ts-check
// One synchronous workspace per Node isolate. Only numeric sample metadata
// enters Rust. Both builds use the same bounded graph and v1 layout.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const MAX = 4096, ROW = 24, LIMIT = 65536, WORDS = 2 + MAX * ROW + 2 * LIMIT;
/** @typedef {{ start: number, key: boolean, discardable: boolean }} Packet */
/** @typedef {{ poc: number, idr: boolean, reference: boolean, refs: number[] }} Header */
/** @typedef {{ engine: 'rust-native' | 'rust-wasm', words: Uint32Array, run: () => number }} Kernel */
/** @typedef {{ engine: 'rust-native' | 'rust-wasm' | 'js', seek: number[][], shared: number[][] }} Graph */
/** @type {Kernel | null | undefined} */
let native;
/** @type {Kernel | null | undefined} */
let wasm;

/** @returns {Kernel | null} */
function loadNative() {
  if (process.platform !== 'win32' || process.arch !== 'x64') return null;
  const run = createRequire(import.meta.url)('./hevc-index.win32-x64.node');
  if (typeof run !== 'function' || run.name !== 'hevc_index_v1') return null;
  const buffer = new ArrayBuffer(WORDS * 4);
  return { engine: 'rust-native', words: new Uint32Array(buffer), run: () => run(buffer) };
}

/** @returns {Kernel | null} */
function loadWasm() {
  const module = new WebAssembly.Module(readFileSync(new URL('hevc-index.wasm', import.meta.url)));
  const { memory, input_ptr, hevc_index_v1 } = new WebAssembly.Instance(module).exports;
  if (!(memory instanceof WebAssembly.Memory) || typeof input_ptr !== 'function' || typeof hevc_index_v1 !== 'function') return null;
  return { engine: 'rust-wasm', words: new Uint32Array(memory.buffer, input_ptr(), WORDS), run: () => hevc_index_v1() };
}

/**
 * @param {Kernel} kernel @param {Packet[]} packets @param {ArrayLike<number>} order
 * @param {Header[]} headers @param {number} bits @returns {Graph | null}
 */
function compiled(kernel, packets, order, headers, bits) {
  const n = packets.length, w = kernel.words;
  w[0] = n;
  w[1] = bits;
  for (let i = 0, at = 2; i < n; i++, at += ROW) {
    const p = packets[i], h = headers[i];
    w[at] = order[i];
    w[at + 1] = p.start;
    w[at + 2] = h.poc;
    w[at + 3] = +p.key | (+p.discardable << 1) | (+h.idr << 2) | (+h.reference << 3);
    w[at + 4] = h.refs.length;
    for (let k = 0; k < h.refs.length; k++) w[at + 5 + k] = h.refs[k];
  }
  const total = kernel.run();
  // A rejected graph must not be retried with a more permissive backend.
  if (!Number.isInteger(total) || total < n || total > LIMIT) return null;
  const base = 2 + n * ROW;
  const seek = new Array(n), shared = new Array(n);
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const end = w[2 + i * ROW + 23], count = end - cursor;
    if (count < 1 || count > 128 || end > total) return null;
    const from = base + 2 * cursor;
    // Copy before another call can reuse this workspace. A future CRA may
    // precede a B picture in decode order even when it follows it on screen.
    const ids = new Array(count), others = new Array(count - 1);
    for (let k = 0; k < count; k++) ids[k] = w[from + k];
    for (let k = 0; k < others.length; k++) others[k] = w[from + count + k];
    if (ids[0] !== packets[i].start || ids[count - 1] !== i) return null;
    seek[i] = ids;
    shared[i] = others;
    cursor = end;
  }
  return cursor === total ? { engine: kernel.engine, seek, shared } : null;
}

/** The same proof for platforms without either Rust runtime.
 * @param {Packet[]} packets @param {ArrayLike<number>} order @param {Header[]} headers
 * @param {number} bits @returns {Graph | null} */
function javascript(packets, order, headers, bits) {
  const n = packets.length, rank = new Uint32Array(n).fill(n);
  let origin = 0, start = 0;
  for (let j = 0; j < n; j++) {
    const i = order[j], h = headers[i], p = packets[i];
    if (rank[i] !== n || i < start) return null;
    if (p.key) {
      if (p.discardable || !h.reference || h.refs.length) return null;
      start = i;
    } else if (!j || h.idr) return null;
    if (h.idr) origin = j;
    if (p.start !== start || h.poc !== (j - origin) % 2 ** bits) return null;
    rank[i] = j;
  }
  const seek = new Array(n), shared = new Array(n);
  let budget = LIMIT;
  for (let i = 0; i < n; i++) {
    const p = packets[i], required = new Set([p.start, i]);
    for (const delta of headers[i].refs) {
      const j = order[rank[i] + delta];
      if (!(j >= p.start && j < i) || packets[j].discardable || !headers[j].reference) return null;
      for (const parent of seek[j]) {
        if (parent < p.start) return null;
        required.add(parent);
      }
    }
    if (required.size > 128 || (budget -= required.size) < 0) return null;
    const ids = [...required].sort((a, b) => a - b);
    seek[i] = ids;
    shared[i] = ids.slice(0, -1).sort((a, b) => rank[a] - rank[b]);
  }
  return { engine: 'js', seek, shared };
}

/** Resolve short-term POC references to validated decode dependencies.
 * @param {Packet[]} packets @param {ArrayLike<number>} order @param {Header[]} headers
 * @param {number} pocBits @param {string} [mode] @returns {Graph | null} */
export function hevcDependencies(packets, order, headers, pocBits, mode = process.env.OPENFILM_HEVC_INDEX) {
  const n = packets.length;
  if (!n || n > MAX || n !== order.length || n !== headers.length ||
      !Number.isInteger(pocBits) || pocBits < 4 || pocBits > 16) return null;
  // A large Exp-Golomb delta must not wrap to a valid signed word.
  for (let i = 0; i < n; i++) {
    const p = packets[i], h = headers[i];
    if (!Number.isInteger(order[i]) || order[i] < 0 || order[i] >= n ||
        !Number.isInteger(p.start) || p.start < 0 || p.start > i ||
        !Number.isInteger(h.poc) || h.poc < 0 || h.poc >= 2 ** pocBits || h.refs.length > 16) return null;
    for (const delta of h.refs) if (!Number.isInteger(delta) || Math.abs(delta) >= n) return null;
  }
  if (mode !== 'js') {
    if (mode !== 'rust-wasm') {
      try {
        if (native === undefined) native = loadNative();
        if (native) return compiled(native, packets, order, headers, pocBits);
      } catch { native = null; }
    }
    try {
      if (wasm === undefined) wasm = loadWasm();
      if (wasm) return compiled(wasm, packets, order, headers, pocBits);
    } catch { wasm = null; }
  }
  return javascript(packets, order, headers, pocBits);
}
