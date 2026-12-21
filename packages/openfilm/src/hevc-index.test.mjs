import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { hevcDependencies } from './hevc-index.mjs';

const windows = process.platform === 'win32' && process.arch === 'x64';
const modes = windows ? ['rust-native', 'rust-wasm', 'js'] : ['rust-wasm', 'js'];
function chain(n, gop = n) {
  const order = Array.from({ length: n }, (_, i) => i);
  const packets = order.map((i) => ({ key: !(i % gop), start: i - (i % gop), discardable: false }));
  const headers = packets.map(({ key, start }, i) => ({
    poc: (i - start) % 16, idr: key, reference: true, refs: key ? [] : [-1],
  }));
  return [packets, order, headers, 4];
}

for (const mode of modes) {
  test(mode + ' deduplicates reference subtrees and maps reusable pictures by presentation time', () => {
    const [packets, , headers] = chain(5);
    const order = [0, 3, 2, 4, 1];
    for (const [rank, i] of order.entries()) headers[i].poc = rank;
    headers[1].refs = [-4];
    headers[2].refs = [-2, 2];
    headers[3].refs = headers[4].refs = [-1, 1];
    const result = hevcDependencies(packets, order, headers, 4, mode);
    assert.equal(result.engine, mode);
    assert.deepEqual(result.seek[4], [0, 1, 2, 4]);
    assert.deepEqual(result.shared, [[], [0], [0, 1], [0, 2, 1], [0, 2, 1]]);
    const snapshot = structuredClone(result);
    assert.equal(hevcDependencies(...chain(97, 33), mode).seek[96].length, 31);
    assert.deepEqual(result, snapshot, 'workspace reuse cannot change previous results');
  });

  test(mode + ' keeps leading pictures before CRA on the preceding access point', () => {
    const [packets, , headers] = chain(5);
    packets[2].key = true;
    packets[2].start = packets[4].start = 2;
    headers[2].refs = [];
    headers[2].poc = 3;
    headers[3].poc = 2;
    headers[3].refs = [-1, 1];
    const args = [packets, [0, 1, 3, 2, 4], headers, 4, mode];
    const result = hevcDependencies(...args);
    assert.deepEqual(result.seek[3], [0, 1, 2, 3]);
    assert.deepEqual(result.shared[4], [2]);
    headers[4].refs = [-2]; // legal decode ID but transitively crosses the access point
    assert.equal(hevcDependencies(...args), null);
  });

  test(mode + ' rejects unprovable timestamps, references and excessive output', () => {
    for (const corrupt of [
      (p, o) => { o[2] = 1; },
      (p, o) => { o[2] = 2 ** 32 + 2; },
      (p) => { p[2].start = 1; },
      (p) => { p[1].discardable = true; },
      (p, o, h) => { h[1].reference = false; },
      (p, o, h) => { h[1].poc = 0; },
      (p, o, h) => { h[2].refs = Array(17).fill(-1); },
      (p, o, h) => { h[2].refs = [2 ** 32 - 1]; },
      (p, o, h) => { h[2].refs = [-3]; },
      (p, o, h) => { h[2].refs = [1]; },
      (p, o, h) => { h[2].refs = [0]; },
    ]) {
      const args = chain(5);
      corrupt(...args);
      assert.equal(hevcDependencies(...args, mode), null, String(corrupt));
    }
    assert.equal(hevcDependencies(...chain(128), mode).seek[127].length, 128);
    assert.equal(hevcDependencies(...chain(129), mode), null);
    assert.equal(hevcDependencies(...chain(4096, 32), mode), null); // aggregate > 65536
    assert.equal(hevcDependencies(...chain(4096, 30), mode).shared.length, 4096);
    assert.equal(hevcDependencies(...chain(4097, 3), mode), null);
  });
}

test('Rust and JS agree on shuffled, overlapping and damaged reference graphs', () => {
  let seed = 0x751fee3;
  const next = (m) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % m;
  };
  for (let trial = 0; trial < 2000; trial++) {
    const n = next(63) + 2, bits = 4 + next(13);
    const [packets, order, headers] = chain(n);
    for (let i = n - 1; i > 1; i--) {
      const j = 1 + next(i);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const rank = new Array(n);
    order.forEach((i, r) => { rank[i] = r; });
    for (const [i, h] of headers.entries()) {
      h.poc = rank[i] % 2 ** bits;
      // References must be decoded already, but can be displayed in the future.
      if (i) h.refs = Array.from({ length: 1 + next(5) }, () => rank[next(i)] - rank[i]);
    }
    switch (trial % 6) {
      case 1: order[0] = order[1]; break;
      case 2: headers[next(n)].poc++; break;
      case 3: packets[next(n)].discardable = true; break;
      case 4: headers[next(n)].refs.push(1 - next(4)); break;
    }
    const args = [packets, order, headers, bits];
    const ref = hevcDependencies(...args, 'js');
    if (trial % 6 === 0) assert.ok(ref);
    for (const engine of modes) {
      if (engine !== 'js') assert.deepEqual(hevcDependencies(...args, engine), ref && { ...ref, engine }, engine + ' trial ' + trial);
    }
  }
});

test('missing native binary falls back to the same WASM kernel, then to JavaScript if both are absent', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-hevc-loader-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'hevc-index.mjs');
  copyFileSync(new URL('./hevc-index.mjs', import.meta.url), file);
  const { hevcDependencies: fallback } = await import(pathToFileURL(file).href);
  const args = [...chain(33, 17), 'auto'];
  const graph = fallback(...args);
  assert.equal(graph.engine, 'js');
  copyFileSync(new URL('./hevc-index.wasm', import.meta.url), join(dir, 'hevc-index.wasm'));
  const { hevcDependencies: wasm } = await import(pathToFileURL(file).href + '?wasm');
  assert.deepEqual(wasm(...args), { ...graph, engine: 'rust-wasm' });
  assert.deepEqual(hevcDependencies(...args), { ...graph, engine: modes[0] });
});

if (windows) test('Node-API boundary rejects wrong types, lengths, shared buffers and untrusted counts', () => {
  const run = createRequire(import.meta.url)('./hevc-index.win32-x64.node');
  const data = new Uint32Array(2 + 24 * 4096 + 2 * 65536);
  data[0] = 0xffffffff;
  data[1] = 8;
  for (const input of [null, new ArrayBuffer(4), data, new SharedArrayBuffer(data.byteLength), data.buffer]) {
    assert.equal(run(input), 0);
  }
});

if (process.env.OPENFILM_SIX_HDR_PROJECT) test('six original HDR cameras have identical dependency plans on all backends', async (t) => {
  const { hevcPreviewIndex } = await import('../../../plugins/film/lib/hevc-preview-index.mjs');
  const files = Array.from({ length: 6 }, (_, i) => join(process.env.OPENFILM_SIX_HDR_PROJECT, 'assets', 'cam0' + (i + 1) + '.mov'));
  const previous = process.env.OPENFILM_HEVC_INDEX;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENFILM_HEVC_INDEX;
    else process.env.OPENFILM_HEVC_INDEX = previous;
  });
  let reference;
  for (const mode of modes) {
    process.env.OPENFILM_HEVC_INDEX = mode;
    const indexes = await Promise.all(files.map((file) => hevcPreviewIndex(file)));
    const graphs = indexes.map(({ engine, ...index }) => {
      assert.equal(engine, mode);
      const { packets, shared } = index;
      assert.equal(shared.length, packets.length);
      for (const [i, packet] of packets.entries()) {
        assert.deepEqual(shared[i], packet.seek.filter((k) => k !== i).sort((a, b) => packets[a].pts - packets[b].pts));
      }
      return index;
    });
    if (reference) assert.deepEqual(graphs, reference);
    else reference = graphs;
  }
});
