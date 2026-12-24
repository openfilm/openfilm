import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mkdtempSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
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

async function adjacentFixture(t) {
  const { file, bytes, index } = fixture(t);
  const packets = index.packets;
  let offset = 128;
  for (const [i, p] of packets.entries()) {
    if (i === 3) offset++; // Even a one-byte gap separates reads.
    p.offset = offset;
    bytes.fill(i + 1, offset, offset + p.size);
    offset += p.size;
  }
  packets[8].seek = [0, 1, 2, 3, 4, 6, 7, 8]; // Packet five is not a dependency.
  writeFileSync(file, bytes);
  index.revision = sampleRevision(statSync(file));
  const handle = await open(file);
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  const queue = previewPackets();
  assert.ok(queue.remember(file, index, 'id'));
  return { file, bytes, packets, queue, prototype };
}

test('one read per adjacent run stops at gaps, omitted packets and the requested target', async (t) => {
  const { file, bytes, packets, queue, prototype } = await adjacentFixture(t);
  const reads = t.mock.method(prototype, 'read');
  for (const [skip, starts] of [[0, [0, 3, 6]], [1, [1, 3, 6]], [3, [3, 6]], [5, [6]], [7, [8]]]) {
    const ids = packets[8].seek.slice(skip);
    const expected = Buffer.concat(ids.map(i => bytes.subarray(packets[i].offset, packets[i].offset + packets[i].size)));
    assert.deepEqual(await queue.read(file, 'id', 8, undefined, skip), expected);
    assert.deepEqual(reads.mock.calls.map(c => c.arguments[3]), starts.map(i => packets[i].offset));
    assert.equal(reads.mock.calls.reduce((len, c) => len + c.arguments[2], 0), expected.length);
    reads.mock.resetCalls();
  }
});

test('short reads discard the entire group and bounds are checked before the first read', async (t) => {
  const { file, queue, prototype } = await adjacentFixture(t);
  const read = prototype.read;
  const reads = t.mock.method(prototype, 'read', function (out, dest, size, offset) {
    return read.call(this, out, dest, size - (dest === 0 ? 1 : 0), offset);
  });
  assert.equal(await queue.read(file, 'id', 8, undefined, 8), null);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(await queue.read(file, 'id', 8), null);
  assert.equal(reads.mock.callCount(), 3);
  assert.ok(reads.mock.calls.every(c => c.this.fd === -1));
  reads.mock.restore();
  assert.ok(await queue.read(file, 'id', 8));
});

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
  assert.deepEqual(await queue.read(file, 'id', 31, undefined, 2), expected.subarray(500 + 501));
  assert.deepEqual(await queue.read(file, 'id', 31, undefined, 10), expected.subarray(-531));
  for (const skip of [11, -1, 1.5, NaN, '1', Infinity]) {
    assert.equal(await queue.read(file, 'id', 31, undefined, skip), null);
  }
  assert.equal(await queue.read(file, 'different', 31, undefined, 2), null);
  assert.equal(await queue.read(file, 'different', 31), null);
  assert.equal(await previewPackets().read(file, 'id', 31), null);
  for (const i of [-1, 32, 1.25, NaN, '31', null, { offset: 1, size: 50 }]) {
    assert.equal(await queue.read(file, 'id', i), null);
  }
  writeFileSync(file, Buffer.alloc(bytes.length + 1));
  assert.equal(await queue.read(file, 'id', 31, undefined, 2), null);
  assert.equal(await queue.read(file, 'id', 31), null);
});

test('through merges two nearby verified targets in decode order, without intervening or duplicate packets', async (t) => {
  const { file, index, bytes } = fixture(t);
  const queue = previewPackets();
  const p = index.packets;
  p[5].seek = [0, 1, 4, 5];
  p[17].seek = [0, 2, 4, 7, 8, 16, 17];
  p[18].seek = [0, 2, 4, 7, 8, 16, 17, 18];
  assert.ok(queue.remember(file, index, 'id'));
  p[17].seek.length = 0;
  const packed = (...ids) => Buffer.concat(ids.map(i => bytes.subarray(p[i].offset, p[i].offset + p[i].size)));
  assert.deepEqual(await queue.read(file, 'id', 5, undefined, 0, 17), packed(0, 1, 2, 4, 5, 7, 8, 16, 17));
  assert.deepEqual(await queue.read(file, 'id', 17, undefined, 0, 18), packed(0, 2, 4, 7, 8, 16, 17, 18));
  assert.deepEqual(await queue.read(file, 'id', 17, undefined, 2), packed(4, 7, 8, 16, 17));
  writeFileSync(file, Buffer.alloc(bytes.length + 1));
  assert.equal(await queue.read(file, 'id', 5, undefined, 0, 17), null);
});

test('through never drops a missing target, combines different access points or accepts prefix trimming', async (t) => {
  const { file, index } = fixture(t);
  const queue = previewPackets();
  index.packets[8].seek = [];
  delete index.packets[10].seek;
  Object.assign(index.packets[12], { key: true, start: 12, seek: [12] });
  assert.ok(queue.remember(file, index, 'id'));
  for (const through of [5, 4, -1, 6.1, null, NaN, Infinity, '6', [6], 8, 10, 12, 18]) {
    assert.equal(await queue.read(file, 'id', 5, undefined, 0, through), null);
  }
  assert.equal(await queue.read(file, 'id', 8, undefined, 0, 9), null);
  assert.equal(await queue.read(file, 'id', 30, undefined, 0, 32), null);
  assert.equal(await queue.read(file, 'id', 5, undefined, 1, 6), null);
  assert.equal(await queue.read(file, 'old', 5, undefined, 0, 6), null);
});

test('through enforces both budgets on the deduplicated union', async (t) => {
  const { file, index } = fixture(t);
  const handle = await open(file);
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  const queue = previewPackets();
  index.packets = Array.from({ length: 121 }, (_, i) => ({
    offset: 128 + i * 8, size: 8, start: 0, key: i === 0, seek: i ? [0, i] : [0],
  }));
  index.packets[119].seek = Array.from({ length: 120 }, (_, i) => i);
  assert.ok(queue.remember(file, index, 'id'));
  assert.equal((await queue.read(file, 'id', 118, undefined, 0, 119)).length, 120 * 8);
  const reads = t.mock.method(prototype, 'read');
  assert.equal(await queue.read(file, 'id', 119, undefined, 0, 120), null);
  const size = 4 * 1024 ** 2;
  truncateSync(file, 128 + 3 * size + 1);
  index.revision = sampleRevision(statSync(file));
  index.packets = index.packets.slice(0, 3).map((p, i) => ({ ...p, offset: 128 + i * size, size: size + (i === 2 ? 1 : 0) }));
  assert.ok(queue.remember(file, index, 'id'));
  assert.equal(await queue.read(file, 'id', 1, undefined, 0, 2), null);
  assert.equal(reads.mock.callCount(), 0);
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

test('six parallel lanes have independent buffers, and a group given up hands its slots to the next one', async (t) => {
  const { file, index } = fixture(t);
  /* How long a group waits for slots is the next test's. Here it may take as long as a busy computer needs. */
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const queue = previewPackets();
  queue.remember(file, index, 'id');
  const read = (signal) => queue.read(file, 'id', 31, signal);
  const old = Array.from({ length: 6 }, () => new AbortController());
  const gone = new AbortController();
  const lanes = Promise.allSettled([
    ...old.map(({ signal }) => read(signal)),
    read(gone.signal),
    ...Array.from({ length: 5 }, () => read()),
  ]);
  const tooMany = read();
  for (const c of old) c.abort(new Error('new target'));
  gone.abort(new Error('newer target'));
  assert.equal(await tooMany, null, 'only the next group may wait');
  assert.equal(getEventListeners(gone.signal, 'abort').length, 0);
  const done = await lanes;
  assert.deepEqual(done.slice(0, 7).map((r) => r.reason?.message), [...Array(6).fill('new target'), 'newer target']);
  const buffers = done.slice(7).map((r) => r.value);
  assert.equal(new Set(buffers).size, 5);
  assert.ok(buffers.every((b) => b.equals(buffers[0])));
  assert.deepEqual(await read(), buffers[0]);
  await assert.rejects(read(gone.signal), /newer target/);
  // Every slot is free again.
  assert.ok((await Promise.all(Array.from({ length: 6 }, () => read()))).every((b) => b.equals(buffers[0])));
});

test('a group waits only briefly for the slots of a slow disk, and a changed file never waits', async (t) => {
  const { file, queue, prototype } = await adjacentFixture(t);
  const gate = Promise.withResolvers();
  const read = prototype.read;
  t.mock.method(prototype, 'read', async function (...args) {
    await gate.promise;
    return read.apply(this, args);
  });
  const slow = Array.from({ length: 6 }, () => queue.read(file, 'id', 8));
  let waited = false;
  const late = queue.read(file, 'id', 8).then((r) => { waited = true; return r; });
  assert.equal(await queue.read(file, 'an older revision', 8), null);
  assert.equal(waited, false);
  assert.equal(await late, null);
  gate.resolve();
  assert.ok((await Promise.all(slow)).every(Buffer.isBuffer));
  assert.ok(Buffer.isBuffer(await queue.read(file, 'id', 8)));
});

// Hold a build at an explicit gate until all readers have made it past
// stat(). Waiting for the subscriptions avoids timing races on slow disks.
async function subscribed(...signals) {
  const deadline = Date.now() + 5000;
  while (signals.some((signal) => !getEventListeners(signal, 'abort').length)) {
    assert.ok(Date.now() < deadline, 'readers joined the in-flight index');
    await setImmediate();
  }
}

test('a shared build publishes one reusable JSON document and matching packet table', async (t) => {
  const { file, index, bytes } = fixture(t);
  const gate = Promise.withResolvers();
  let builds = 0;
  const queue = previewPackets(async (path) => {
    assert.equal(path, file);
    builds++;
    return gate.promise;
  });
  const signals = Array.from({ length: 6 }, () => new AbortController().signal);
  const waiting = Promise.all(signals.map((signal) => queue.describe(file, signal)));
  await subscribed(...signals);
  assert.equal(builds, 1);
  gate.resolve(index);
  const documents = await waiting;
  assert.equal(new Set(documents).size, 1);
  const result = JSON.parse(documents[0]);
  assert.equal(result.revision, undefined);
  assert.equal(result.selective, true);
  assert.equal(result.bytes, bytes.length);
  assert.match(result.identity, /^[0-9a-f]{64}$/);
  assert.deepEqual(result.packets, index.packets);
  assert.ok(signals.every((signal) => getEventListeners(signal, 'abort').length === 0));

  const { offset, size } = index.packets[0];
  index.packets[0].offset = 0;
  assert.equal(await queue.describe(file), documents[0]);
  assert.deepEqual(await queue.read(file, result.identity, 0), bytes.subarray(offset, offset + size));
  assert.equal(builds, 1);
});

test('cancelling one reader promptly releases it without stopping the other reader', async (t) => {
  const { file, index } = fixture(t);
  const gate = Promise.withResolvers();
  let signal;
  const queue = previewPackets(async (_, shared) => {
    signal = shared;
    return gate.promise;
  });
  const first = new AbortController();
  const second = new AbortController();
  const reason = new Error('obsolete cut');
  const cancelled = assert.rejects(queue.describe(file, first.signal), (err) => err === reason);
  const waiting = queue.describe(file, second.signal);
  await subscribed(first.signal, second.signal);
  first.abort(reason);
  assert.equal(signal.aborted, false);
  const prompt = await Promise.race([cancelled.then(() => true), setImmediate(false)]);
  gate.resolve(index);
  await cancelled;
  assert.ok(JSON.parse(await waiting).selective);
  assert.ok(prompt, 'the cancelled reader must not wait for an unrelated layer');
  assert.equal(signal.aborted, false);
  assert.equal(getEventListeners(second.signal, 'abort').length, 0);
});

test('the last reader stops the build and a new reader can start before the old build drains', async (t) => {
  const { file, index } = fixture(t);
  const old = Promise.withResolvers();
  const builds = [];
  const queue = previewPackets(async (_, signal) => {
    builds.push(signal);
    return builds.length === 1 ? old.promise : { ...index, marker: 'fresh' };
  });
  const a = new AbortController();
  const b = new AbortController();
  const readers = Promise.allSettled([queue.describe(file, a.signal), queue.describe(file, b.signal)]);
  await subscribed(a.signal, b.signal);
  a.abort(new Error('left'));
  await setImmediate();
  assert.equal(builds[0].aborted, false);
  b.abort(new Error('right'));
  const results = await readers;
  assert.deepEqual(results.map((r) => r.reason), [a.signal.reason, b.signal.reason]);
  assert.equal(builds[0].aborted, true);
  assert.equal(builds.length, 1);
  const json = await queue.describe(file);
  assert.equal(JSON.parse(json).marker, 'fresh');
  old.resolve(index);
  assert.equal(await queue.describe(file), json);
  assert.equal(builds.length, 2);
  await assert.rejects(queue.describe(file, a.signal), /left/);
});

test('failed and unsupported index builds are retried on the next request', async (t) => {
  const { file, bytes, index } = fixture(t);
  let attempts = 0;
  const queue = previewPackets(async () => {
    if (++attempts === 1) throw new Error('transient read error');
    if (attempts === 2) return null;
    if (attempts === 3) return { ...index, revision: 'stale' };
    const revision = sampleRevision(statSync(file));
    if (attempts === 4) writeFileSync(file, Buffer.concat([bytes, Buffer.of(1)]));
    return { ...index, revision };
  });
  await assert.rejects(queue.describe(file), /transient read error/);
  assert.equal(await queue.describe(file), null);
  assert.equal(await queue.describe(file), null);
  assert.equal(await queue.describe(file), null, 'changed between opening the index and publishing it');
  const result = await queue.describe(file);
  assert.ok(JSON.parse(result).selective);
  assert.equal(await queue.describe(file), result);
  assert.equal(attempts, 5);
});

test('a replacement invalidates both completed and in-flight indexes', async (t) => {
  const { file, bytes, index } = fixture(t);
  let builds = 0;
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const queue = previewPackets(async (path, signal) => {
    const current = { ...index, revision: sampleRevision(statSync(path)) };
    if (++builds === 2) {
      started.resolve(signal);
      await gate.promise;
    }
    return current;
  });
  const initial = JSON.parse(await queue.describe(file));
  writeFileSync(file, Buffer.alloc(bytes.length + 1, 2));
  const pending = queue.describe(file);
  const stale = await started.promise;
  writeFileSync(file, Buffer.alloc(bytes.length + 2, 3));
  const fresh = await queue.describe(file);
  const result = JSON.parse(fresh);
  assert.equal(stale.aborted, true);
  gate.resolve();
  assert.equal(await pending, null);
  assert.notEqual(result.identity, initial.identity);
  assert.equal(result.bytes, bytes.length + 2);
  assert.equal(await queue.read(file, initial.identity, 0), null);
  assert.deepEqual(await queue.read(file, result.identity, 0), Buffer.alloc(index.packets[0].size, 3));
  assert.equal(await queue.describe(file), fresh);
  assert.equal(builds, 3);
});

test('JSON cache hits refresh the shared LRU and evicted descriptions are rebuilt', async (t) => {
  const { file, dir, bytes, index } = fixture(t);
  const other = join(dir, 'other.mov');
  writeFileSync(other, bytes);
  let builds = 0;
  const queue = previewPackets(async (path) => {
    builds++;
    return { ...index, revision: sampleRevision(statSync(path)) };
  });
  const saved = await queue.describe(file);
  const evicted = await queue.describe(other);
  for (let i = 0; i < 10; i++) queue.remember(join(dir, i + '.mov'), index, 'id');
  assert.equal(await queue.describe(file), saved);
  queue.remember(join(dir, 'overflow.mov'), index, 'id');
  assert.equal(await queue.read(other, JSON.parse(evicted).identity, 0), null);
  assert.equal(await queue.describe(file), saved);
  assert.equal(builds, 2);
  assert.equal(await queue.describe(other), evicted);
  assert.equal(builds, 3);
});

test('large index JSON stays out of the cache while compact packet reads still work', async (t) => {
  const { file, index } = fixture(t);
  let builds = 0;
  const queue = previewPackets(async () => {
    builds++;
    return { ...index, description: 'x'.repeat(2 * 1024 ** 2) };
  });
  const { identity, selective } = JSON.parse(await queue.describe(file));
  assert.equal(selective, true);
  assert.ok(await queue.read(file, identity, 0));
  assert.equal(JSON.parse(await queue.describe(file)).identity, identity);
  assert.equal(builds, 2);
});

test('the folder shares 6 MiB of index JSON by recency without dropping its compact read tables', async (t) => {
  const { dir, bytes, index } = fixture(t);
  const files = Array.from({ length: 6 }, (_, i) => join(dir, i + '.mov'));
  for (const file of files) writeFileSync(file, bytes);
  const builds = [];
  const queue = previewPackets(async path => {
    builds.push(files.indexOf(path));
    return { ...index, revision: sampleRevision(statSync(path)), metadata: 'x'.repeat(1200 * 1024) };
  });
  const documents = [];
  for (const file of files.slice(0, 5)) documents.push(await queue.describe(file));
  assert.equal(await queue.describe(files[0], undefined, 1), documents[0]);
  await queue.describe(files[5]);
  assert.deepEqual(builds, [0, 1, 2, 3, 4, 5]);
  assert.ok(await queue.read(files[1], JSON.parse(documents[1]).identity, 0));
  assert.equal(await queue.describe(files[0]), documents[0]);
  assert.equal(await queue.describe(files[1]), documents[1]);
  assert.deepEqual(builds, [0, 1, 2, 3, 4, 5, 1]);
});

test('a fallback catalog never grants packed reads, even if it carries apparent seek lists', async t => {
  const { file, index } = fixture(t);
  const queue = previewPackets(async () => ({ ...index, paged: true }));
  const { selective, identity } = JSON.parse(await queue.describe(file));
  assert.equal(selective, false);
  assert.equal(await queue.read(file, identity, 0), null);
});
