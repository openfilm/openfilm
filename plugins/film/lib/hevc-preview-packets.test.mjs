import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sampleRevision } from './avc-samples.mjs';
import { previewPackets } from './hevc-preview-packets.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-hevc-packets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'camera.mov');
  const bytes = Buffer.alloc(65536);
  const packets = Array.from({ length: 32 }, (_, i) => {
    const offset = 128 + 2000 * i,
      size = 500 + i;
    bytes.fill(i + 1, offset, offset + size);
    return { offset, size, key: i === 0, start: 0, seek: i ? [0, i] : [0] };
  });
  packets[31].seek = [0, 1, 5, 9, 13, 17, 21, 25, 29, 30, 31];
  writeFileSync(file, bytes);
  const revision = sampleRevision(statSync(file));
  return { dir, file, bytes, index: { packets, revision } };
}

test('gathers only the required access units in decode order and isolates each folder', async (t) => {
  const { file, bytes, index } = fixture(t);
  const queue = previewPackets();
  const expected = Buffer.concat(
    index.packets[31].seek.map((i) => {
      const { offset, size } = index.packets[i];
      return bytes.subarray(offset, offset + size);
    })
  );
  assert.equal(queue.remember(file, index, 'id'), true);
  index.packets[31].seek.length = 1;
  index.packets[0].offset = 1;
  assert.deepEqual(await queue.read(file, 'id', 31), expected);
  assert.equal(await queue.read(file, 'different', 31), null);
  assert.equal(await previewPackets().read(file, 'id', 31), null);
  for (const i of [-1, 32, 1.25, NaN, '31', null, { offset: 1, size: 50 }]) {
    assert.equal(await queue.read(file, 'id', i), null);
  }
  writeFileSync(file, Buffer.alloc(bytes.length + 1));
  assert.equal(await queue.read(file, 'id', 31), null);
});

test('rejects malformed sample locations, unindexed targets and oversized batches', async (t) => {
  const { file, index } = fixture(t);
  const queue = previewPackets();
  for (const patch of [
    { offset: -8 },
    { offset: 129 },
    { offset: 2 ** 40 },
    { size: -1 },
    { size: 2 ** 25 },
    { size: 1.5 },
    { seek: [0, -1, 1] },
    { seek: [0, 0, 1] },
    { seek: [0, 2] },
    { start: 1 },
  ]) {
    const damaged = structuredClone(index);
    Object.assign(damaged.packets[1], patch);
    assert.equal(queue.remember(file, damaged, 'id'), false);
    assert.equal(await queue.read(file, 'id', 1), null);
  }
  const outside = structuredClone(index);
  outside.packets.at(-1).offset = 65535;
  queue.remember(file, outside, 'out');
  assert.equal(await queue.read(file, 'out', 31), null);
  delete index.packets[30].seek;
  assert.equal(queue.remember(file, index, 'other'), true);
  assert.equal(await queue.read(file, 'other', 30), null);
  const big = structuredClone(index);
  for (const [i, p] of big.packets.entries()) {
    p.offset = 128 + i * 8 * 1024 ** 2;
    p.size = 8 * 1024 ** 2;
  }
  queue.remember(file, big, 'size');
  assert.equal(await queue.read(file, 'size', 1), null);
  for (const p of index.packets) delete p.seek;
  assert.equal(queue.remember(file, index, 'unindexed'), false);
});

test('enforces the 12-source LRU and updates recency on valid requests', async (t) => {
  const { file, dir, index } = fixture(t);
  const queue = previewPackets();
  queue.remember(file, index, 'id');
  for (let n = 0; n < 11; n++) queue.remember(join(dir, n + '.mov'), index, 'id');
  assert.ok(await queue.read(file, 'id', 0));
  for (let n = 11; n < 22; n++) queue.remember(join(dir, n + '.mov'), index, 'id');
  assert.ok(await queue.read(file, 'id', 0));
  for (let n = 22; n < 34; n++) queue.remember(join(dir, n + '.mov'), index, 'id');
  assert.equal(await queue.read(file, 'id', 0), null);
});

test('the aggregate packet budget evicts a file before the source count limit', async (t) => {
  const { file, dir, index } = fixture(t);
  const queue = previewPackets();
  queue.remember(file, index, 'id');
  const many = {
    revision: index.revision,
    packets: Array.from({ length: 50_000 }, (_, i) => ({ offset: 128 + 8 * i, size: 8, key: true, start: i, seek: [i] })),
  };
  assert.ok(queue.remember(join(dir, 'second.mp4'), many, 'second'));
  assert.ok(queue.remember(join(dir, 'third.mov'), many, 'third'));
  assert.equal(await queue.read(file, 'id', 0), null);
});

test('six parallel lanes have independent buffers and abort releases the slot', async (t) => {
  const { file, index } = fixture(t);
  const queue = previewPackets();
  queue.remember(file, index, 'id');
  const controller = new AbortController();
  const first = queue.read(file, 'id', 31, controller.signal);
  const rest = Array.from({ length: 5 }, () => queue.read(file, 'id', 31));
  assert.equal(await queue.read(file, 'id', 31), null);
  controller.abort(new Error('new target'));
  await assert.rejects(first, /new target/);
  const buffers = await Promise.all(rest);
  assert.equal(new Set(buffers).size, 5);
  assert.ok(buffers.every((b) => b.equals(buffers[0])));
  assert.deepEqual(await queue.read(file, 'id', 31), buffers[0]);
  await assert.rejects(queue.read(file, 'id', 31, controller.signal), /new target/);
});
