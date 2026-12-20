import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexedOrder, presentationOrder } from './video-index.mjs';

const reference = (samples) => Uint32Array.from(samples, (_, i) => i).sort((a, b) => samples[a].pts - samples[b].pts);
test('Rust maintains stable presentation order across B frames and long recordings', () => {
  const samples = Array.from({ length: 120000 }, (_, i) => ({
    pts: i === 800 ? Number.MAX_SAFE_INTEGER : 2 ** 34 + ((i * 937) % 49000) * 33367,
  }));
  const expected = reference(samples);
  const actual = presentationOrder(samples);
  assert.deepEqual(actual, expected);
  for (const length of [1, 10, 1023, 1024, 8192]) {
    const subset = samples.slice(0, length);
    assert.deepEqual(indexedOrder(subset), reference(subset));
  }
  assert.deepEqual(actual, expected, 'independent of later WASM calls');
  assert.equal(indexedOrder([...samples, { pts: 0 }]), null);
});
test('sequential samples, equal timestamps, discontinuities and unsupported clocks', () => {
  for (const pts of [[0, 0, 0], [3, 2, 1, 0], [0, 100, 200], [2 ** 40, 0, 2 ** 32, 1]]) {
    const samples = pts.map(pts => ({ pts }));
    assert.deepEqual(indexedOrder(samples), reference(samples));
    assert.deepEqual(presentationOrder(samples), reference(samples));
  }
  for (const pts of [NaN, Infinity, -1, 1.1, 2 ** 53]) assert.equal(indexedOrder([{ pts }]), null);
});
