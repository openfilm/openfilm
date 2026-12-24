import assert from 'node:assert/strict';
import childProcess, { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import http, { get } from 'node:http';
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createNativePreview } from './hevc-native.mjs';

// Stub all three boundaries. No process, GPU, socket or source media is required.
const folder = 'http://localhost:4521/p/test/';
const track = { of: '/p/test/camera%201.mov', identity: 'a'.repeat(64), index: 4 };
const config = Buffer.from([1, 2, ...Array(14).fill(0), 1, 2, 2, 0, 0, 3, 3,
  ...[32, 33, 34].flatMap(type => [type, 0, 1, 0, 2, type * 2, 1])]);
// Decode order differs from display order. Packet 2 is absent from this target's plan.
const pts = [0, 133333, 33333, 66667, 100000];
const seek = [0, 1, 3, 4];
const samples = pts.map((_, i) => Buffer.from([0, 0, 0, 3, 2, 1, i]));
const packed = Buffer.concat(seek.map(i => samples[i]));
const handle = (i) => (1n << 63n) + BigInt(i);
function reply(id, stamps) {
  return ['OK', id, ...stamps.flatMap((stamp, i) => [handle(i), stamp])].join(' ');
}
const scene = [2, 0, 1].map(lane => {
  const row = Array(64).fill(0);
  row[2] = (lane - 1) / 7;
  row[60] = lane;
  return row;
});
const cameras = (index = 4, refs = [], count = 3) =>
  Array.from({ length: count }, (_, i) => ({ ...track, of: '/p/test/' + i + '.mov', index, refs }));

function fixture(t) {
  const table = {
    identity: track.identity, selective: true, width: 3840, height: 2160, rotation: 90,
    description: config.toString('base64'),
    packets: pts.map((stamp, i) => ({ pts: stamp, size: samples[i].length, key: i === 0, seek: i === 4 ? seek : [0] })),
  };
  const h = {
    table, frame: { url: folder + 'film.html?load=1' }, fetches: [], writes: [], imports: [], sends: [],
    decoding: Promise.withResolvers(),
    head() { return new Response(null, { headers: { 'x-openfilm-media-id': table.identity } }); },
    packets(url) {
      const skip = Number(url.searchParams.get('skip'));
      const data = packed.subarray(samples[0].length * skip);
      return new Response(data, { headers: { 'content-length': String(data.length) } });
    },
  };
  function response(url, options) {
    assert.equal(url.origin, new URL(folder).origin);
    assert.equal(options.headers['Cache-Control'], 'no-store');
    assert.equal(options.headers['Accept-Encoding'], 'identity');
    assert.equal(options.agent.options.keepAlive, true);
    assert.ok(options.signal instanceof AbortSignal);
    h.fetches.push(url);
    if (options.method === 'HEAD') {
      assert.equal(options.headers.Range, undefined);
      h.ranges?.push('HEAD');
      return h.head(url);
    }
    if (url.pathname === '/p/test/__film/hevc-index') return Response.json(h.index?.(url) ?? table);
    if (options.headers?.Range) return h.range(url, options);
    assert.equal(url.pathname, '/p/test/__film/hevc-packets');
    return h.packets(url, options);
  }
  const request = t.mock.method(http, 'get', (url, options, onResponse) => {
    const socket = new EventEmitter();
    queueMicrotask(async () => {
      try {
        const r = await response(url, options);
        const input = Object.assign(new PassThrough(), {
          statusCode: r.status, headers: Object.fromEntries(r.headers), complete: !h.truncated,
        });
        onResponse(input);
        const bytes = Buffer.from(await r.arrayBuffer());
        if (input.destroyed) return;
        const n = h.split ?? bytes.length;
        for (let at = 0; at < bytes.length; at += n) input.write(bytes.subarray(at, at + n));
        input.end();
      } catch (e) { socket.emit('error', e); }
    });
    return socket;
  });
  const mock = t.mock.method(childProcess, 'spawn', (file, args, opts) => {
    assert.match(file, /openfilm-preview\.exe$/);
    assert.deepEqual(args, [String(process.pid)]);
    assert.equal(opts.windowsHide, true);
    const child = h.child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null,
    });
    child.stdin.on('data', bytes => {
      h.writes.push(bytes);
      if (bytes.toString('ascii', 0, 4) === 'OFP1' && bytes.readUInt32LE(8) < 0x80000000) h.decoding.resolve();
    });
    child.stdin.on('finish', () => {
      child.exitCode = 0;
      child.stdout.end();
      child.emit('exit', 0);
    });
    return child;
  });
  t.after(() => { h.engine?.close(); mock.mock.restore(); request.mock.restore(); syncBuiltinESMExports(); });
  syncBuiltinESMExports();
  assert.equal(spawn, mock, 'the native launcher must be replaced before any request');
  assert.equal(get, request, 'the loopback transport must be replaced before any request');
  const sharedTexture = {
    importSharedTexture(options) {
      if (h.rejectF16 && options.textureInfo.pixelFormat === 'rgbaf16') throw Error('F16 unavailable');
      const texture = { ...options, releases: 0, release() { this.releases++; } };
      h.imports.push(texture);
      return texture;
    },
    async sendSharedTexture({ frame, importedSharedTexture }, meta) {
      assert.equal(frame, h.frame);
      assert.equal(importedSharedTexture, h.imports[h.sends.length]);
      h.sends.push(meta);
      if (h.pauseTarget && meta.slot === 0) await h.pauseTarget.promise;
      if (h.failSend) throw Error('renderer disconnected');
    },
  };
  // Exercise the wire protocol on non-Windows CI too. Restore platform
  // detection synchronously before any asynchronous operation.
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const arch = Object.getOwnPropertyDescriptor(process, 'arch');
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    Object.defineProperty(process, 'arch', { value: 'x64' });
    h.engine = createNativePreview({ sharedTexture });
  } finally {
    Object.defineProperty(process, 'platform', platform);
    Object.defineProperty(process, 'arch', arch);
  }
  h.request = (tracks = [track], id = 91, scene, signal, stream, progressive) =>
    h.engine.request(h.frame, id, tracks, folder, scene, signal, stream, progressive);
  h.answer = line => {
    h.child.stdout.write(line.slice(0, 4));
    h.child.stdout.write(line.slice(4) + '\r\n');
  };
  return h;
}

test('OFP1 retains packet boundaries, maps sparse references by plan position and only releases pictures with no outstanding references', async t => {
  const h = fixture(t);
  const tracks = [
    { ...track, refs: [3, 1] },
    { ...track, of: '/p/test/b.mov', refs: [0] },
    { ...track, of: '/p/test/c.mov' },
  ];
  const pending = h.request(tracks);
  await h.decoding.promise;
  const wire = Buffer.concat(h.writes);
  assert.equal(wire.toString('ascii', 0, 4), 'OFP1');
  assert.equal(wire.readUInt32LE(4), 1);
  assert.equal(wire.readUInt32LE(8), 3);
  let pos = 12;
  for (const slots of [[3, 2], [1, 0], [0, 0]]) {
    assert.equal(wire.readUInt32LE(pos), config.length);
    assert.equal(wire.readUInt16LE(pos + 4), seek.length);
    assert.deepEqual([...wire.subarray(pos + 6, pos + 8)], slots);
    pos += 8;
    assert.deepEqual(wire.subarray(pos, pos + config.length), config);
    pos += config.length;
    for (const i of seek) {
      assert.equal(wire.readBigInt64LE(pos), BigInt(pts[i]));
      assert.equal(wire.readUInt32LE(pos + 8), samples[i].length);
      pos += 12;
      assert.deepEqual(wire.subarray(pos, pos + samples[i].length), samples[i]);
      pos += samples[i].length;
    }
  }
  assert.equal(pos, wire.length);
  const expected = [[0, 0, 4], [0, 1, 3], [0, 2, 1], [1, 0, 4], [1, 1, 0], [2, 0, 4]];
  h.answer(reply(1, expected.map(([, , index]) => pts[index])));
  await pending;
  assert.deepEqual(h.sends, expected.map(([lane, slot, index]) => ({ id: 91, lane, slot, pts: pts[index], rotation: 90 })));
  for (const [i, texture] of h.imports.entries()) {
    const { handle: { ntHandle }, ...info } = texture.textureInfo;
    assert.equal(ntHandle.readBigUInt64LE(), handle(i));
    assert.deepEqual(info, {
      pixelFormat: 'p010le', codedSize: { width: 3840, height: 2160 }, timestamp: h.sends[i].pts,
      colorSpace: { primaries: 'bt2020', matrix: 'bt2020-ncl', transfer: 'hlg', range: 'limited' },
    });
    assert.equal(texture.releases, 1);
  }
  for (const texture of h.imports.slice(1)) texture.allReferencesReleased();
  const ack = i => Buffer.from('4f465031010000000'+i+'000080', 'hex');
  const released = [1,2,3,4,5].map(ack);
  assert.deepEqual(Buffer.concat(h.writes).subarray(wire.length), Buffer.concat(released));
  h.imports[0].allReferencesReleased();
  assert.deepEqual(Buffer.concat(h.writes).subarray(wire.length), Buffer.concat([...released, ack(0)]));
});

test('six lanes can return all eighteen 64-bit handles, including long timeline timestamps', async t => {
  const h = fixture(t);
  const long = pts.map(p => p + 80_000_000_000);
  h.table.packets.forEach((p, i) => { p.pts = long[i]; });
  const lanes = Array.from({ length: 6 }, (_, i) => ({ ...track, of: '/p/test/' + i + '.mov', refs: [1, 3] }));
  const pending = h.request(lanes);
  await h.decoding.promise;
  const line = reply(1, lanes.flatMap(() => [long[4], long[1], long[3]]));
  assert.ok(line.length > 512);
  h.answer(line);
  await pending;
  assert.equal(h.sends.length, 18);
  assert.deepEqual(h.sends.at(-1), { id: 91, lane: 5, slot: 2, pts: long[3], rotation: 90 });
});

test('only the common prefix is reused, the target is always fetched and a new revision resets both samples and table', async t => {
  const h = fixture(t);
  h.split = 4;
  let wire;
  for (const id of [1, 2, 3]) {
    if (id === 3) h.table.identity = 'b'.repeat(64);
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const pending = h.request([{ ...track, identity: h.table.identity }], 100 + id);
    await h.decoding.promise;
    const body = Buffer.concat(h.writes).subarray(12);
    wire ??= body;
    assert.deepEqual(body, wire);
    h.answer(reply(id, [pts[4]]));
    await pending;
    h.imports.at(-1).allReferencesReleased();
    assert.deepEqual(Object.fromEntries(h.fetches.at(-1).searchParams), {
      of: track.of, identity: h.table.identity, frame: '4', ...(id === 2 && { skip: '3' }),
    });
  }
  assert.deepEqual(h.fetches.map(u => u.pathname.split('-').at(-1)), ['index', 'packets', 'packets', 'index', 'packets']);
});

for (const refs of [[2], [1, 1], [4], [1, 0, 3]]) {
  test('reject unverified or ambiguous references before reading samples ' + JSON.stringify(refs), async t => {
    const h = fixture(t);
    await assert.rejects(h.request([{ ...track, refs }]));
    // Only the unique but unsupported reference requires a table read.
    assert.equal(h.fetches.length, refs[0] === 2 ? 1 : 0);
    assert.ok(h.fetches.every(u => u.pathname.endsWith('/hevc-index')));
    assert.equal(h.writes.length, 0);
  });
}

for (const [name, response] of [
  ['short', () => new Response(packed.subarray(1), { headers: { 'content-length': String(packed.length) } })],
  ['larger than expected', () => new Response(packed, { headers: { 'content-length': String(packed.length + 1) } })],
  ['refused', () => new Response(null, { status: 204 })],
]) test('no compressed bytes reach the helper when the response is ' + name, async t => {
  const h = fixture(t);
  h.packets = response;
  await assert.rejects(h.request());
  assert.equal(h.writes.length, 0);
  assert.equal(h.imports.length, 0);
});

for (const [name, line] of [
  ['wrong serial', reply(2, [pts[4], pts[1]])],
  ['missing reference', reply(1, [pts[4]])],
  ['mismatched reference PTS', reply(1, [pts[4], pts[3]])],
  ['null handle', 'OK 1 1 100000 0 133333'],
  ['oversized handle', 'OK 1 1 100000 18446744073709551616 133333'],
  ['decoder failure', 'ERR 1 unsupported'],
]) test('reject the entire group before importing on ' + name, async t => {
  const h = fixture(t);
  const pending = h.request([{ ...track, refs: [1] }]);
  await h.decoding.promise;
  h.answer(line);
  await assert.rejects(pending);
  assert.equal(h.imports.length, 0);
  assert.ok(h.child.stdin.writableEnded);
});

test('a request after a failed one gets a new helper and a freshly read table', async t => {
  const h = fixture(t);
  const failed = h.request();
  await h.decoding.promise;
  const stopped = h.child;
  h.answer('ERR 1 unsupported');
  await assert.rejects(failed);
  assert.ok(stopped.stdin.writableEnded);
  h.decoding = Promise.withResolvers();
  const pending = h.request([track], 92);
  await h.decoding.promise;
  assert.notEqual(h.child, stopped);
  h.answer(reply(1, [pts[4]]));
  await pending;
  assert.deepEqual(h.sends.map(({ id }) => id), [92]);
  assert.deepEqual(h.fetches.map(u => u.pathname.split('-').at(-1)), ['index', 'packets', 'index', 'packets']);
});

test('a superseded frame cannot receive textures, and requests do not overlap', async t => {
  const h = fixture(t);
  const pending = h.request();
  await h.decoding.promise;
  await assert.rejects(h.request());
  h.frame.url += '&reloaded=1';
  h.answer(reply(1, [pts[4]]));
  await assert.rejects(pending);
  assert.equal(h.imports.length, 0);
});

test('closing during decode rejects the pending request without waiting for a reply', async t => {
  const h = fixture(t);
  const pending = h.request();
  await h.decoding.promise;
  h.engine.close();
  await assert.rejects(pending);
  assert.ok(h.child.stdin.writableEnded);
  assert.equal(h.imports.length, 0);
});

test('disconnect during send releases every imported texture exactly once', async t => {
  const h = fixture(t);
  h.failSend = true;
  const pending = h.request([{ ...track, refs: [0] }]);
  await h.decoding.promise;
  h.answer(reply(1, [pts[4], pts[0]]));
  await assert.rejects(pending, /renderer disconnected/);
  assert.deepEqual(h.imports.map(texture => texture.releases), [1, 1]);
  assert.ok(h.child.stdin.writableEnded);
});

test('join two checked plans and map the last decoded picture back to its requested slot', async t => {
  const h = fixture(t);
  h.table.packets[2].seek = [0, 1, 2];
  const all = Buffer.concat(samples);
  h.packets = () => new Response(all, { headers: { 'content-length': String(all.length) } });
  const pending = h.request([{ ...track, index: 2, refs: [4, 1] }]);
  await h.decoding.promise;
  const wire = Buffer.concat(h.writes);
  assert.equal(h.fetches.at(-1).searchParams.get('through'), '4');
  assert.deepEqual([...wire.subarray(16, 20)], [5, 0, 3, 2]);
  h.answer(reply(1, [pts[4], pts[2], pts[1]]));
  await pending;
  assert.deepEqual(h.sends.map(m => [m.slot, m.pts]), [[1, pts[4]], [0, pts[2]], [2, pts[1]]]);
});

test('OFP1 composite serializes paint order before the cameras and returns only first-lane F16 HLG slots', async t => {
  const h = fixture(t);
  h.table.packets[2].seek = [0, 1, 2];
  const all = Buffer.concat(samples);
  h.packets = () => new Response(all, { headers: { 'content-length': String(all.length) } });
  const pending = h.request(cameras(2, [4, 1]), 15, scene);
  await h.decoding.promise;
  const wire = Buffer.concat(h.writes);
  assert.equal(wire.readUInt32LE(8), 0x40000003);
  let pos = 12;
  for (const row of scene) for (const value of row) {
    assert.equal(wire.readFloatLE(pos), Math.fround(value));
    pos += 4;
  }
  assert.equal(wire.readUInt32LE(pos), config.length);
  assert.deepEqual([...wire.subarray(pos + 4, pos + 8)], [5, 0, 3, 2]);
  h.answer(reply(1, [pts[4], pts[2], pts[1]]));
  await pending;
  assert.deepEqual(h.sends, [[1, 4], [0, 2], [2, 1]].map(([slot, i]) =>
    ({ id: 15, lane: 0, slot, composite: true, rotation: 0, pts: pts[i] })));
  for (const [i, { textureInfo, releases }] of h.imports.entries()) {
    assert.equal(textureInfo.pixelFormat, 'rgbaf16');
    assert.equal(textureInfo.timestamp, h.sends[i].pts);
    assert.deepEqual(textureInfo.codedSize, { width: 3840, height: 2160 });
    assert.deepEqual(textureInfo.colorSpace, { matrix: 'rgb', primaries: 'bt2020', transfer: 'hlg', range: 'full' });
    assert.equal(releases, 1);
  }
  for (const i of [2, 0, 1]) h.imports[i].allReferencesReleased();
  assert.deepEqual(h.writes.slice(-3).map(buf => buf.readUInt32LE(8)), [0x80000002, 0x80000000, 0x80000001]);
});

for (const i of [4, 1]) test('composite rejects mismatched input PTS for packet ' + i + ' before native decode', async t => {
  const h = fixture(t);
  const wrong = structuredClone(h.table);
  wrong.packets[i].pts++;
  h.index = url => url.searchParams.get('of') === '/p/test/1.mov' ? wrong : h.table;
  await assert.rejects(h.request(cameras(4, [1]), 4, scene));
  assert.equal(h.writes.length, 0);
});

test('an unsupported fp16 import cannot disable ordinary P010 sharing', async t => {
  const h = fixture(t);
  h.rejectF16 = true;
  const first = h.request(cameras(), 1, scene);
  await h.decoding.promise;
  h.answer(reply(1, [pts[4]]));
  await assert.rejects(first, /F16 unavailable/);
  assert.equal(h.sends.length, 0);
  h.decoding = Promise.withResolvers();
  const retry = h.request(cameras(), 2);
  await h.decoding.promise;
  h.answer(reply(1, cameras().map(() => pts[4])));
  await retry;
  assert.deepEqual(h.imports.map(t => t.textureInfo.pixelFormat), Array(3).fill('p010le'));
});

test('cancel frees the caller immediately, drains all stale slots, then reuses the same worker', async t => {
  const h = fixture(t);
  const abort = new AbortController();
  const pending = h.request(cameras(4, [1, 3]), 40, scene, abort.signal);
  await h.decoding.promise;
  const original = h.child;
  const submitted = h.writes.length;
  abort.abort();
  abort.abort();
  assert.equal(await pending, false);
  assert.deepEqual(h.writes.slice(submitted), [Buffer.from('4f4650310100000000000090', 'hex')]);
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  const preempt = new AbortController();
  const waiting = h.request(cameras(), 42, scene, preempt.signal);
  await new Promise(resolve => setImmediate(resolve));
  preempt.abort();
  assert.equal(await waiting, false);
  const next = h.request(cameras(), 41, scene);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.writes.length, 0);
  h.answer(reply(1, [pts[4], pts[1], pts[3]]));
  await h.decoding.promise;
  assert.equal(h.child, original);
  assert.deepEqual(h.writes.slice(0, 4).map(b => [b.readUInt32LE(4), b.readUInt32LE(8)]),
    [[1, 0x80000000], [1, 0x80000001], [1, 0x80000002], [2, 0x40000003]]);
  assert.equal(h.imports.length, 0);
  h.answer(reply(2, [pts[4]]));
  await next;
  assert.deepEqual(h.sends.map(m => m.id), [41]);
});

test('different camera decode orders can produce the same target and reference timestamps', async t => {
  const h = fixture(t);
  const reordered = structuredClone(h.table);
  reordered.packets[3].pts = pts[4];
  reordered.packets[4].pts = pts[3];
  reordered.packets[3].seek = [0, 1, 3];
  const tracks = cameras(4, [3, 1]);
  tracks[1] = { ...tracks[1], index: 3, refs: [4, 1] };
  h.index = url => url.searchParams.get('of') === tracks[1].of ? reordered : h.table;
  const request = h.request(tracks, 8, scene);
  await h.decoding.promise;
  h.answer(reply(1, [pts[4], pts[3], pts[1]]));
  await request;
  assert.deepEqual(h.sends.map(m => [m.slot, m.pts]), [[0, pts[4]], [1, pts[3]], [2, pts[1]]]);
});

// The source contains gaps between samples and B-frames are displayed out of
// decode order. Neither the gaps nor previously-fed samples may reach Rust.
function streaming(t) {
  const h = fixture(t);
  const media = Buffer.alloc(176, 255);
  const order = [0, 2, 3, 4, 1, ...Array.from({ length: 11 }, (_, i) => i + 5)];
  const packets = order.map((_, i) => {
    const offset = 16 + i * 9;
    media[offset] = i;
    return { offset, size: 7, pts: order.indexOf(i) * 1000, key: !i, seek: i ? [0, i] : [0] };
  });
  Object.assign(h.table, { order, packets, bytes: media.length });
  h.ranges = [];
  h.range = (url, options) => {
    assert.match(url.pathname, /^\/p\/test\/[0-5]\.mov$/);
    const [lo, hi] = options.headers.Range.slice(6).split('-').map(Number);
    h.ranges.push([lo, hi]);
    const data = media.subarray(lo, hi + 1);
    return new Response(data, { status: 206, headers: {
      'content-range': 'bytes ' + lo + '-' + hi + '/' + media.length,
      'content-length': String(data.length), 'x-openfilm-media-id': track.identity,
    } });
  };
  h.stream = (at, n, token = 12) => h.request(cameras(order[at], order.slice(at + 1, at + n)), at, scene, undefined, token);
  return h;
}

test('sequential OFP1 advances the decode and display cursors separately and checks even empty end batches', async t => {
  const h = streaming(t);
  h.split = 5;
  let id = 0;
  for (const [at, n, flags, from, to] of [[0, 2, 1, 0, 11], [2, 3, 0, 11, 13], [5, 3, 2, 13, 16], [8, 2, 2, 16, 16]]) {
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const pending = h.stream(at, n);
    await h.decoding.promise;
    const expectedRange = from === to ? 'HEAD' : [16 + from * 9, 16 + (to - 1) * 9 + 6];
    assert.deepEqual(h.ranges.slice(-3), Array(3).fill(expectedRange));
    const wire = Buffer.concat(h.writes);
    assert.equal(wire.readUInt32LE(8), 0x60000003);
    const wanted = Array.from({ length: n }, (_, i) => (at + i) * 1000);
    let pos = 12 + 3 * 64 * 4;
    for (let lane = 0; lane < 3; lane++) {
      assert.equal(wire.readUInt32LE(pos), flags);
      assert.equal(wire.readUInt32LE(pos + 4), n);
      pos += 8;
      for (const value of wanted) {
        assert.equal(wire.readBigInt64LE(pos), BigInt(value));
        pos += 8;
      }
      assert.equal(wire.readUInt32LE(pos), config.length);
      assert.equal(wire.readUInt32LE(pos + 4), to - from);
      pos += 8;
      assert.deepEqual(wire.subarray(pos, pos + config.length), config);
      pos += config.length;
      for (let i = from; i < to; i++) {
        assert.equal(wire.readBigInt64LE(pos), BigInt(h.table.packets[i].pts));
        assert.equal(wire.readUInt32LE(pos + 8), 7);
        assert.equal(wire[pos + 12], i);
        pos += 19;
      }
    }
    assert.equal(pos, wire.length);
    h.answer(reply(++id, wanted));
    await pending;
    assert.deepEqual(h.sends.slice(-n).map(m => [m.slot, m.pts]), wanted.map((pts, i) => [i, pts]));
  }
  assert.equal(h.ranges.length, 12);
});

for (const [name, change] of [
  ['stale revision', r => r.headers.set('x-openfilm-media-id', 'b'.repeat(64))],
  ['unexpected file length', r => r.headers.set('content-range', 'bytes 16-112/177')],
  ['wrong length', r => r.headers.set('content-length', '1')],
  ['non-range response', r => Object.defineProperty(r, 'status', { value: 200 })],
]) test('never forwards a stream range with ' + name, async t => {
  const h = streaming(t);
  const range = h.range;
  h.range = (...args) => { const r = range(...args); change(r); return r; };
  await assert.rejects(h.stream(0, 2), /Unverified HEVC response/);
  assert.equal(h.writes.length, 0);
});

for (const [name, mutate] of [
  ['camera order', tracks => tracks.reverse()],
  ['revision', tracks => { tracks[0].identity = 'b'.repeat(64); }],
  ['display position', tracks => { tracks[0].index = 3; }],
  ['nonconsecutive references', tracks => { tracks[0].refs = [1]; }],
]) test('rejects a stream discontinuity in ' + name + ' and resets the cursor on failure', async t => {
  const h = streaming(t);
  const first = h.stream(0, 1);
  await h.decoding.promise;
  h.answer(reply(1, [0]));
  await first;
  h.writes.length = 0;
  const tracks = cameras(2);
  mutate(tracks);
  await assert.rejects(h.request(tracks, 2, scene, undefined, 12));
  assert.equal(h.writes.length, 0);
  h.decoding = Promise.withResolvers();
  const restarted = h.stream(4, 1);
  await h.decoding.promise;
  const wire = Buffer.concat(h.writes);
  assert.equal(wire.readUInt32LE(12 + 3 * 64 * 4), 1);
  h.answer(reply(wire.readUInt32LE(4), [4000]));
  await restarted;
});

test('an eight-frame backward drag reads one verified range per track and sends only the dependency union', async t => {
  const h = streaming(t);
  h.split = 3;
  const wanted = [9, 8, 7, 6, 5, 1, 4, 3];
  const stamps = wanted.map(i => h.table.packets[i].pts);
  h.table.packets[7].seek = [0, 1, 6, 7];
  const pending = h.request(cameras(wanted[0], wanted.slice(1)), 25, scene);
  await h.decoding.promise;
  const wire = Buffer.concat(h.writes);
  assert.equal(wire.readUInt32LE(8), 0x50000003);
  assert.deepEqual(h.ranges, Array(3).fill([16, 103]));
  let pos = 12 + 3 * 64 * 4;
  for (let lane = 0; lane < 3; lane++) {
    assert.equal(wire.readUInt32LE(pos), 0xc0000000 + wanted.length);
    pos += 4;
    for (const pts of stamps) {
      assert.equal(wire.readBigInt64LE(pos), BigInt(pts));
      pos += 8;
    }
    assert.equal(wire.readUInt32LE(pos), config.length);
    assert.equal(wire.readUInt32LE(pos + 4), 9);
    pos += 8;
    assert.equal(wire.subarray(pos, pos + 32).toString('hex'), track.identity);
    pos += 32;
    assert.deepEqual(Array.from({ length: 9 }, (_, i) => wire.readUInt16LE(pos + 2 * i)),
      [0, 1, 3, 4, 5, 6, 7, 8, 9]);
    pos += 18;
    assert.deepEqual([...wire.subarray(pos, pos + 9)], [255, 36, 128, 64, 16, 12, 4, 2, 1]);
    pos += 9 + config.length;
    for (const i of [0, 1, 3, 4, 5, 6, 7, 8, 9]) {
      assert.equal(wire.readBigInt64LE(pos), BigInt(h.table.packets[i].pts));
      assert.equal(wire[pos + 12], i);
      pos += 19;
    }
  }
  assert.equal(pos, wire.length);
  h.answer(reply(1, stamps));
  await pending;
  assert.deepEqual(h.sends.map(m => [m.slot, m.pts]), stamps.map((pts, slot) => [slot, pts]));
  assert.ok(h.sends.every(m => m.composite && m.lane === 0));
});

const burstPts = [1000, 2000, 3000, 4000];
const part = 'PART 1 0 ' + handle(0) + ' 1000';
const commands = h => h.writes.map(b => [b.readUInt32LE(4), b.readUInt32LE(8)]);
async function progressiveBurst(h, stop, enabled = true) {
  const pending = h.request(cameras(2, [3, 4, 1]), 91, scene, stop?.signal, undefined, enabled);
  await h.decoding.promise;
  assert.equal(h.writes[0].readUInt32LE(8), enabled === true ? 0x70000003 : 0x50000003);
  h.writes.length = 0;
  return { pending };
}

test('the target is published before OK and an early release is never re-granted', async t => {
  const h = streaming(t);
  const { pending } = await progressiveBurst(h);
  h.answer(part);
  assert.deepEqual(h.sends, [{ id: 91, lane: 0, slot: 0, pts: 1000, rotation: 0, composite: true, early: true }]);
  assert.equal(h.imports[0].textureInfo.handle.ntHandle.readBigUInt64LE(), handle(0));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.imports[0].releases, 1);
  assert.equal(h.writes.length, 0);
  h.imports[0].allReferencesReleased();
  assert.deepEqual(commands(h), [[1, 0x80000000]]);
  h.answer(reply(1, burstPts));
  await pending;
  assert.deepEqual(h.sends.map(m => m.pts), burstPts);
  for (const texture of h.imports) {
    assert.equal(texture.releases, 1);
    texture.allReferencesReleased();
  }
  assert.deepEqual(commands(h), burstPts.map((_, i) => [1, 0x80000000 + i]));
});

test('progressive requests also accept an ordinary complete OK', async t => {
  const h = streaming(t);
  const { pending } = await progressiveBurst(h);
  h.answer(reply(1, burstPts));
  await pending;
  assert.deepEqual(h.sends.map(m => m.pts), burstPts);
});

for (const terminal of [reply(1, burstPts), 'ERR 1 800704C7', 'ERR 1 80004005']) {
  test('a cancelled PART stays leased to the renderer across ' + terminal.split(' ').slice(0, 3).join(' '), async t => {
    const h = streaming(t);
    h.pauseTarget = Promise.withResolvers();
    const stop = new AbortController();
    const { pending } = await progressiveBurst(h, stop);
    const worker = h.child;
    h.answer(part);
    stop.abort();
    assert.equal(await pending, false);
    assert.deepEqual(commands(h), [[1, 0x90000000]]);
    h.answer(terminal);
    const expected = [[1, 0x90000000]];
    if (terminal.startsWith('OK')) for (let i = 1; i < 4; i++) expected.push([1, 0x80000000 + i]);
    assert.deepEqual(commands(h), expected);
    assert.equal(h.imports.length, 1);
    assert.equal(h.imports[0].releases, 0);
    assert.equal(worker.stdin.writableEnded, false);
    h.pauseTarget.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.imports[0].releases, 1);
    h.imports[0].allReferencesReleased();
    h.imports[0].allReferencesReleased();
    assert.deepEqual(commands(h), [...expected, [1, 0x80000000]]);
    h.decoding = Promise.withResolvers();
    const next = h.request(cameras(2, [3, 4, 1]), 92, scene);
    await h.decoding.promise;
    assert.equal(h.child, worker);
    h.answer(reply(2, burstPts));
    await next;
    assert.deepEqual(h.sends.map(m => m.id), [91, 92, 92, 92, 92]);
  });
}

test('a PART racing behind cancellation is acknowledged once without importing it', async t => {
  const h = streaming(t);
  const stop = new AbortController();
  const { pending } = await progressiveBurst(h, stop);
  stop.abort();
  h.answer(part);
  h.answer(reply(1, burstPts));
  assert.equal(await pending, false);
  assert.equal(h.imports.length, 0);
  assert.deepEqual(commands(h), [[1, 0x90000000], ...burstPts.map((_, i) => [1, 0x80000000 + i])]);
});

test('cancelling after OK does not wait for or revoke an in-flight renderer transfer', async t => {
  const h = streaming(t);
  const stop = new AbortController();
  const { pending } = await progressiveBurst(h, stop);
  h.pauseTarget = Promise.withResolvers();
  h.answer(part);
  h.answer(reply(1, burstPts));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.sends.length, 4);
  stop.abort();
  assert.equal(await pending, false);
  assert.equal(h.writes.length, 0, 'a completed native job cannot be cancelled');
  assert.deepEqual(h.imports.map(tex => tex.releases), [0, 1, 1, 1]);
  h.failSend = true;
  h.pauseTarget.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.imports[0].releases, 1);
  h.imports[0].allReferencesReleased();
  assert.deepEqual(commands(h), [[1, 0x80000000]]);
});

test('only the active native retry gets a cancel, with its own serial', async t => {
  const h = streaming(t);
  const stop = new AbortController();
  const { pending } = await progressiveBurst(h, stop);
  h.decoding = Promise.withResolvers();
  h.answer('ERR 1 800700aa');
  await h.decoding.promise;
  assert.equal(h.writes[0].readUInt32LE(8), 0x70000003);
  h.writes.length = 0;
  stop.abort();
  h.answer('ERR 2 800704c7');
  assert.equal(await pending, false);
  assert.deepEqual(commands(h), [[2, 0x90000000]]);
  assert.equal(h.child.stdin.writableEnded, false);
});

test('closing after PART cancels the submitted job and ignores late renderer ACKs', async t => {
  const h = streaming(t);
  const { pending } = await progressiveBurst(h);
  h.answer(part);
  h.engine.close();
  await assert.rejects(pending);
  assert.equal(h.child.stdin.writableEnded, true);
  assert.equal(h.imports[0].releases, 1);
  h.imports[0].allReferencesReleased();
  assert.deepEqual(commands(h), [[1, 0x90000000]]);
});

test('a navigated frame cannot receive a valid PART', async t => {
  const h = streaming(t);
  const { pending } = await progressiveBurst(h);
  h.frame.url += '&reloaded=1';
  h.answer(part);
  await assert.rejects(pending);
  h.answer('ERR 1 800704c7');
  assert.equal(h.imports.length, 0);
  assert.deepEqual(commands(h), [[1, 0x80000000], [1, 0x90000000]]);
});

test('a decoder error after PART fails the group without replaying or reclaiming the target', async t => {
  const h = streaming(t);
  const { pending } = await progressiveBurst(h);
  h.answer(part);
  h.answer('ERR 1 800700aa');
  await assert.rejects(pending, /800700aa/);
  assert.equal(h.child.stdin.writableEnded, false);
  assert.equal(h.writes.length, 0);
  h.imports[0].allReferencesReleased();
  assert.deepEqual(commands(h), [[1, 0x80000000]]);
});

for (const fail of ['rejectF16', 'failSend']) test('failed PART delivery cancels Rust safely at ' + fail, async t => {
  const h = streaming(t);
  h[fail] = true;
  const { pending } = await progressiveBurst(h);
  h.answer(part);
  await assert.rejects(pending, /F16 unavailable|renderer disconnected/);
  h.answer('ERR 1 800704c7');
  if (h.imports.length) {
    assert.equal(h.imports[0].releases, 1);
    assert.deepEqual(commands(h), [[1, 0x90000000]]);
    h.imports[0].allReferencesReleased();
  }
  assert.deepEqual(commands(h).sort(), [[1, 0x80000000], [1, 0x90000000]]);
});

for (const [name, lines, allowed = 0, enabled = true] of [
  ['no explicit opt-in', [part], 0, 1],
  ['incorrect ordinal', ['PART 1 1 1 1000']],
  ['incorrect serial', ['PART 91 0 1 1000']],
  ['null handle', ['PART 1 0 0 1000']],
  ['oversized handle', ['PART 1 0 18446744073709551616 1000']],
  ['wrong target timestamp', ['PART 1 0 1 2000']],
  ['duplicate target', [part, part], 1],
  ['different final handle', [part, reply(1, burstPts).replace(String(handle(0)), '1')], 1],
  ['different final timestamp', [part, reply(1, [123, 2000, 3000, 4000])], 1],
]) test('PART protocol fails closed on ' + name, async t => {
  const h = streaming(t);
  const { pending } = await progressiveBurst(h, undefined, enabled);
  for (const line of lines) h.answer(line);
  await assert.rejects(pending);
  assert.equal(h.child.stdin.writableEnded, true);
  assert.equal(h.imports.length, allowed);
});

for (const [reason, change] of [
  ['different keys', h => { h.table.packets[3].seek = [2, 3]; }],
  ['oversized interval', h => { h.table.packets[4].offset = 14 << 20; h.table.bytes = 18 << 20; }],
  ['overlap', h => { h.table.packets[4].offset = 17; }],
  ['invalid dependency', h => { h.table.packets[4].seek = [0, 6, 4]; }],
]) test('multi-frame drag never reads an unverified sample range with ' + reason, async t => {
  const h = streaming(t);
  change(h);
  await assert.rejects(h.request(cameras(4, [3, 2, 1]), 1, scene));
  assert.equal(h.ranges.length, 0);
  assert.equal(h.writes.length, 0);
});

test('a multi-frame drag with even one incorrect reference timestamp imports no textures', async t => {
  const h = streaming(t);
  const pending = h.request(cameras(4, [3, 2, 1]), 1, scene);
  await h.decoding.promise;
  h.answer(reply(1, [3000, 2000, 1000, 4001]));
  await assert.rejects(pending);
  assert.equal(h.imports.length, 0);
});

test('a truncated HTTP transfer cannot bootstrap a decoder even when its JSON parses', async t => {
  const h = fixture(t);
  h.truncated = true;
  await assert.rejects(h.request(), /Unverified HEVC response/);
  assert.equal(h.fetches.length, 1);
  assert.equal(h.writes.length, 0);
});

for (const scenario of ['verified graph', 'missing future proof', 'CRA boundary']) {
  test('stream startup keeps hvcC on the RAP and all future dependencies with ' + scenario, async t => {
    const h = streaming(t);
    // Display order is 0,2,3,4,1,5,... . At target 4, packet 1 is needed
    // next and packet 3 is needed beyond the initial eight-picture window.
    h.table.packets[15].seek = [0, 3, 15];
    if (scenario === 'missing future proof') delete h.table.packets[15].seek;
    if (scenario === 'CRA boundary') h.table.packets[1].key = true;
    const pending = h.stream(3, 1);
    await h.decoding.promise;
    assert.deepEqual(h.ranges, Array(3).fill([16, 130]));
    const wire = Buffer.concat(h.writes);
    let pos = 12 + scene.length * 64 * 4;
    const expected = h.table.packets.slice(0, 13).map((_, i) => i);
    if (scenario === 'verified graph') expected.splice(2, 1);
    for (let lane = 0; lane < 3; lane++) {
      assert.equal(wire.readUInt32LE(pos), 1);
      assert.equal(wire.readUInt32LE(pos + 16), config.length);
      assert.equal(wire.readUInt32LE(pos + 20), expected.length);
      pos += 24;
      assert.deepEqual(wire.subarray(pos, pos + config.length), config);
      pos += config.length;
      for (const index of expected) {
        assert.equal(wire[pos + 12], index);
        pos += 19;
      }
    }
    assert.equal(pos, wire.length);
    h.answer(reply(1, [3000]));
    await pending;
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const next = h.stream(4, 1);
    await h.decoding.promise;
    assert.deepEqual(h.ranges.slice(-3), Array(3).fill('HEAD'));
    h.answer(reply(2, [4000]));
    await next;
  });
}

test('P010 playback retries busy once with the identical decode plan and advances all six cursors once', async t => {
  const h = streaming(t);
  const rotations = [0, 90, 180, 270, 90, 0];
  h.index = url => ({ ...h.table, rotation: rotations[Number(url.searchParams.get('of').split('/').at(-1)[0])] });
  // 4 pairs and 1 single per camera fill all 54 physical texture slots.
  for (let i = 1; i <= 5; i++) {
    h.decoding = Promise.withResolvers();
    const held = h.request(cameras(0, i < 5 ? [2] : [], 6), i, undefined, undefined, i);
    await h.decoding.promise;
    h.answer(reply(i, rotations.flatMap(() => i < 5 ? [0, 1000] : [0])));
    await held;
  }
  assert.equal(h.imports.length, 54);
  h.decoding = Promise.withResolvers();
  h.writes.length = h.ranges.length = 0;
  const first = h.request(cameras(0, [2], 6), 7, undefined, undefined, 14);
  await h.decoding.promise;
  const wire = Buffer.concat(h.writes);
  assert.equal(wire.readUInt32LE(8), 0x20000006);
  assert.equal(wire.readUInt32LE(12), 1);
  assert.equal(wire.readUInt32LE(16), 2);
  assert.equal(wire.readBigInt64LE(20), 0n);
  assert.equal(wire.readBigInt64LE(28), 1000n);
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  h.answer('ERR 6 800700aa');
  await new Promise(r => setTimeout(r, 25));
  assert.equal(h.writes.length, 0, 'no speculative retry after the old 10ms timer');
  for (let i = 0; i < 11; i++) h.imports[i].allReferencesReleased();
  h.imports[0].allReferencesReleased();
  await new Promise(r => setImmediate(r));
  assert.equal(h.writes.length, 11, 'duplicate release cannot wake the next group');
  h.imports[11].allReferencesReleased();
  await h.decoding.promise;
  assert.equal(h.writes[11].readUInt32LE(8), 0x8000000b);
  const retry = Buffer.concat(h.writes.slice(12));
  assert.equal(retry.readUInt32LE(4), 7);
  assert.deepEqual(retry.subarray(8), wire.subarray(8));
  assert.equal(h.ranges.length, 6);
  const stamps = rotations.flatMap(() => [0, 1000]);
  h.answer(reply(7, stamps));
  await first;
  assert.deepEqual(h.sends.slice(-12), stamps.map((pts, i) => ({
    id: 7, lane: i >> 1, slot: i % 2, pts, rotation: rotations[i >> 1],
  })));
  assert.ok(h.imports.every(t => t.textureInfo.pixelFormat === 'p010le' && t.releases === 1));
  for (const texture of h.imports.slice(-6)) texture.allReferencesReleased();
  assert.equal(h.writes.at(-1).readUInt32LE(4), 7);
  assert.equal(h.writes.at(-1).readUInt32LE(8), 0x8000000b);
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  const next = h.request(cameras(3, [], 6), 8, undefined, undefined, 14);
  await h.decoding.promise;
  assert.equal(Buffer.concat(h.writes).readUInt32LE(12), 0);
  assert.deepEqual(h.ranges.slice(-6), Array(6).fill([115, 121]));
  h.answer(reply(8, Array(6).fill(2000)));
  await next;
  assert.equal(h.imports.length, 72);
});

test('P010 streaming refuses unmatched timestamps and three pictures per camera', async t => {
  const h = streaming(t);
  await assert.rejects(h.request(cameras(0, [2, 3]), 1, undefined, undefined, 1));
  assert.equal(h.fetches.length, 0);
  const wrong = structuredClone(h.table);
  wrong.packets[2].pts++;
  h.index = url => url.searchParams.get('of') === '/p/test/2.mov' ? wrong : h.table;
  await assert.rejects(h.request(cameras(0, [2]), 2, undefined, undefined, 1));
  assert.equal(h.writes.length, 0);
  assert.equal(h.imports.length, 0);
});

test('a late release after preemption cannot replay a stale group or advance the stream', async t => {
  const h = streaming(t), stop = new AbortController();
  const first = h.stream(0, 1, 5);
  await h.decoding.promise;
  h.answer(reply(1, [0]));
  await first;
  h.decoding = Promise.withResolvers();
  const pending = h.request(cameras(2), 2, scene, stop.signal, 5);
  await h.decoding.promise;
  const writes = h.writes.length;
  h.answer('ERR 2 800700aa');
  await new Promise(r => setImmediate(r));
  stop.abort();
  assert.equal(await pending, false);
  h.imports[0].allReferencesReleased();
  await new Promise(r => setImmediate(r));
  assert.equal(h.writes.length, writes + 1);
  assert.equal(h.writes.at(-1).readUInt32LE(8), 0x80000000);
  assert.equal(h.imports.length, 1);
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  const restarted = h.stream(4, 1, 5);
  await h.decoding.promise;
  assert.equal(Buffer.concat(h.writes).readUInt32LE(12 + 3 * 64 * 4), 1);
  h.answer(reply(3, [4000]));
  await restarted;
});

test('a second busy response falls back without retrying a third time', async t => {
  const h = fixture(t);
  const first = h.request();
  await h.decoding.promise;
  h.decoding = Promise.withResolvers();
  h.answer('ERR 1 800700aa');
  await h.decoding.promise;
  h.answer('ERR 2 800700aa');
  await assert.rejects(first);
  assert.equal(h.writes.filter(buf => buf.toString('ascii', 0, 4) === 'OFP1').length, 2);
  assert.equal(h.fetches.length, 2);
});

for (const line of ['ERR 1 800700ab', 'ERR 1 800700aa detail', 'OK 1 800700aa']) {
  test('only an unambiguous busy HRESULT permits replay, rejecting ' + line, async t => {
    const h = fixture(t);
    const first = h.request();
    await h.decoding.promise;
    const n = h.writes.length;
    h.answer(line);
    await assert.rejects(first);
    assert.equal(h.writes.length, n);
    assert.equal(h.imports.length, 0);
  });
}

test('a release queued before BUSY counts toward capacity and never retries more than once', async t => {
  const h = streaming(t);
  const held = h.stream(0, 1);
  await h.decoding.promise;
  h.answer(reply(1, [0]));
  await held;
  h.decoding = Promise.withResolvers();
  const pending = h.stream(1, 1);
  await h.decoding.promise;
  h.decoding = Promise.withResolvers();
  h.imports[0].allReferencesReleased();
  h.answer('ERR 2 800700aa');
  await h.decoding.promise;
  h.answer('ERR 3 800700aa');
  await assert.rejects(pending);
  assert.equal(h.ranges.length, 6);
  assert.equal(h.sends.length, 1);
});

async function holdFifteen(t) {
  const h = streaming(t);
  for (let i = 1; i <= 5; i++) {
    h.decoding = Promise.withResolvers();
    const held = h.stream(0, 3, i);
    await h.decoding.promise;
    h.answer(reply(i, [0, 1000, 2000]));
    await held;
  }
  h.writes.length = 0;
  h.decoding = Promise.withResolvers();
  return h;
}

test('an oversized burst yields to the exact picture before reading media or writing a native command', async t => {
  const h = await holdFifteen(t);
  const requests = h.fetches.length;
  const pending = h.request(cameras(2, [3, 4, 1]), 91, scene, undefined, undefined, true);
  assert.equal(await pending, 'pressure');
  assert.equal(h.fetches.length, requests);
  assert.equal(h.sends.length, 15);
  assert.equal(h.writes.length, 0);
  h.decoding = Promise.withResolvers();
  const exact = h.request(cameras(3, []), 92, scene);
  await h.decoding.promise;
  h.answer(reply(6, [2000]));
  await exact;
  assert.equal(h.sends.at(-1).pts, 2000);
});

for (const cancel of [false, true]) {
  test('a burst racing an incoming texture release ' + (cancel ? 'can be cancelled before I/O' : 'uses the returned slot'), async t => {
    const h = await holdFifteen(t);
    const requests = h.fetches.length;
    const stop = new AbortController();
    const pending = h.request(cameras(2, [3, 4, 1]), 91, scene, stop.signal, undefined, true);
    assert.equal(h.fetches.length, requests);
    if (cancel) stop.abort();
    h.imports[0].allReferencesReleased();
    if (cancel) {
      assert.equal(await pending, false);
      assert.equal(h.fetches.length, requests);
      assert.equal(h.writes.length, 1);
      return;
    }
    await h.decoding.promise;
    assert.equal(h.writes[0].readUInt32LE(8), 0x80000000);
    assert.equal(h.writes[1].readUInt32LE(8), 0x70000003);
    h.answer(reply(6, [1000, 2000, 3000, 4000]));
    await pending;
    assert.equal(h.sends.length, 19);
  });
}

test('declining speculative work preserves the indexed chain for an exact retry', async t => {
  const h = streaming(t);
  for (let i = 1; i <= 4; i++) {
    h.decoding = Promise.withResolvers();
    const held = h.request(cameras(2, [3, 4, 1]), i, scene);
    await h.decoding.promise;
    h.answer(reply(i, burstPts));
    await held;
  }
  h.writes.length = 0;
  assert.equal(await h.request(cameras(2, [3, 4, 1]), 5, scene), 'pressure');
  h.decoding = Promise.withResolvers();
  const exact = h.request(cameras(3), 6, scene);
  await h.decoding.promise;
  assert.equal(h.writes[0].readUInt32LE(8), 0x50000003);
  h.answer(reply(5, [2000]));
  await exact;
});

test('mixed P010 and RGBA16F leases limit predictions by payload and reopen after the last required ACK', async t => {
  const h = streaming(t);
  for (let i = 1; i <= 4; i++) {
    h.decoding = Promise.withResolvers();
    const held = h.request(cameras(0, [2], 6), i, undefined, undefined, i);
    await h.decoding.promise;
    h.answer(reply(i, Array.from({ length: 6 }, () => [0, 1000]).flat()));
    await held;
  }
  assert.equal(h.imports.length, 48);
  assert.ok(h.imports.every(texture => texture.textureInfo.pixelFormat === 'p010le'));
  h.writes.length = 0;
  const before = h.fetches.length;
  // Six slots are empty, but four RGB frames would exceed a full P010 pool.
  const burst = () => h.request(cameras(2, [3, 4, 1]), 91, scene);
  assert.equal(await burst(), 'pressure');
  assert.equal(h.fetches.length, before);
  assert.equal(h.writes.length, 0);
  h.decoding = Promise.withResolvers();
  const exact = h.request(cameras(3), 92, scene);
  await h.decoding.promise;
  h.answer(reply(5, [2000]));
  await exact;
  assert.equal(h.sends.at(-1).pts, 2000);
  // 41*3 + 5*8 = 163 > 162. The eighth distinct ACK brings that down to 160.
  for (let i = 0; i < 7; i++) h.imports[i].allReferencesReleased();
  h.imports[0].allReferencesReleased();
  assert.equal(await burst(), 'pressure');
  h.decoding = Promise.withResolvers();
  const next = burst();
  h.imports[7].allReferencesReleased();
  await h.decoding.promise;
  h.answer(reply(6, burstPts));
  await next;
  assert.equal(h.sends.length, 53);
});

test('the 18-surface RGB limit is independent of the larger P010 pool', async t => {
  const h = streaming(t);
  for (let i = 1; i <= 6; i++) {
    h.decoding = Promise.withResolvers();
    const held = h.stream(0, 3, i);
    await h.decoding.promise;
    h.answer(reply(i, [0, 1000, 2000]));
    await held;
  }
  h.decoding = Promise.withResolvers();
  const pending = h.stream(3, 3, 6);
  await h.decoding.promise;
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  h.answer('ERR 7 800700aa');
  h.imports[0].allReferencesReleased();
  h.imports[1].allReferencesReleased();
  await new Promise(r => setImmediate(r));
  assert.equal(h.writes.length, 2);
  h.imports[2].allReferencesReleased();
  await h.decoding.promise;
  h.answer(reply(8, [3000, 4000, 5000]));
  await pending;
  assert.equal(h.sends.length, 21);
});

for (const outcome of ['released', 'aborted', 'timeout', 'early ACK']) {
  test('a saturated seek waits for the last required ACK: ' + outcome, async t => {
    const h = streaming(t);
    for (let i = 1; i <= 6; i++) {
      h.decoding = Promise.withResolvers();
      const held = h.stream(0, 3, i);
      await h.decoding.promise;
      h.answer(reply(i, [0, 1000, 2000]));
      await held;
    }
    h.writes.length = 0;
    h.decoding = Promise.withResolvers();
    const stop = new AbortController();
    const { pending } = await progressiveBurst(h, stop);
    h.decoding = Promise.withResolvers();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    if (outcome !== 'early ACK') h.answer('ERR 7 800700aa');
    for (const tex of h.imports.slice(0, 3)) tex.allReferencesReleased();
    await new Promise(r => setImmediate(r));
    t.mock.timers.tick(20);
    await new Promise(r => setImmediate(r));
    assert.equal(h.writes.length, 3);
    if (outcome === 'timeout') {
      t.mock.timers.tick(30);
      await assert.rejects(pending, /surface release timeout/);
      assert.equal(h.writes.length, 3);
      return;
    }
    if (outcome === 'aborted') stop.abort();
    h.imports[3].allReferencesReleased();
    if (outcome === 'early ACK') h.answer('ERR 7 800700aa');
    if (outcome === 'aborted') {
      assert.equal(await pending, false);
      assert.equal(h.writes.length, 4);
    } else {
      await h.decoding.promise;
      assert.equal(h.writes[4].readUInt32LE(8), 0x70000003);
      h.answer(reply(8, burstPts));
      await pending;
      assert.equal(h.sends.length, 22);
    }
  });
}

test('waiting for a texture release is bounded, with no cursor advance or blind retry on timeout', async t => {
  const h = streaming(t);
  const pending = h.stream(0, 1);
  await h.decoding.promise;
  const count = h.writes.length;
  h.answer('ERR 1 800700aa');
  await assert.rejects(pending, /surface release timeout/);
  assert.equal(h.writes.length, count);
  assert.equal(h.sends.length, 0);
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  const restart = h.stream(4, 1);
  await h.decoding.promise;
  assert.equal(Buffer.concat(h.writes).readUInt32LE(12 + 3 * 64 * 4), 1);
  h.answer(reply(1, [4000]));
  await restart;
});

test('one verified read per lane reuses samples across playback, seek and drag but never a stale revision', async t => {
  const h = streaming(t);
  let serial = 0;
  async function run(start, stamps, expected) {
    h.decoding = Promise.withResolvers();
    const n = h.ranges.length;
    const pending = start();
    await h.decoding.promise;
    assert.deepEqual(h.ranges.slice(n), Array(3).fill(expected));
    h.answer(reply(++serial, stamps));
    await pending;
  }
  await run(() => h.stream(0, 2), [0, 1000], [16, 112]);
  await run(() => h.request(cameras(4)), [3000, 3000, 3000], 'HEAD');
  await run(() => h.request(cameras(5, [4, 3, 2]), 3, scene), [5000, 3000, 2000, 1000], 'HEAD');
  await run(() => h.stream(0, 2, 13), [0, 1000], 'HEAD');
  await run(() => h.stream(2, 3, 14), [2000, 3000, 4000], [115, 130]);
  assert.equal(h.fetches.length, 3 + 5 * 3);
  h.head = () => new Response(null, { headers: { 'x-openfilm-media-id': 'c'.repeat(64) } });
  const writes = h.writes.length;
  await assert.rejects(h.request(cameras(4)), /Unverified HEVC response/);
  assert.equal(h.writes.length, writes);
});

for (const problem of ['missing identity', 'wrong size', 'unexpected status', 'incomplete']) {
  test('a cached seek rejects a HEAD response with ' + problem, async t => {
    const h = streaming(t);
    const first = h.stream(0, 2);
    await h.decoding.promise;
    h.answer(reply(1, [0, 1000]));
    await first;
    h.writes.length = 0;
    h.truncated = problem === 'incomplete';
    h.head = () => new Response(null, {
      status: problem === 'unexpected status' ? 206 : 200,
      headers: {
        ...(problem !== 'missing identity' && { 'x-openfilm-media-id': track.identity }),
        ...(problem === 'wrong size' && { 'content-length': String(h.table.bytes + 1) }),
      },
    });
    await assert.rejects(h.request(cameras(3)), /Unverified HEVC response/);
    assert.deepEqual(h.ranges.slice(-3), Array(3).fill('HEAD'));
    assert.equal(h.writes.length, 0);
  });
}

for (const problem of ['busy', 'replaced', 'bad packet']) {
  test('six cold independent seeks on a packed response of ' + problem, async t => {
    const h = streaming(t);
    h.packets = () => problem === 'bad packet'
      ? new Response(Buffer.alloc(13), { headers: { 'content-length': '13' } })
      : new Response(null, { status: 204 });
    const read = h.range;
    h.range = (url, options) => {
      const r = read(url, options);
      if (problem === 'replaced' && url.pathname.endsWith('/5.mov'))
        r.headers.set('x-openfilm-media-id', 'c'.repeat(64));
      return r;
    };
    const pending = h.request(cameras(9, [], 6));
    if (problem === 'busy') {
      await h.decoding.promise;
      const wire = Buffer.concat(h.writes);
      let offset = 12;
      for (let lane = 0; lane < 6; lane++) {
        offset += 8 + config.length;
        for (const i of [0, 9]) {
          assert.equal(wire.readBigInt64LE(offset), BigInt(h.table.packets[i].pts));
          assert.equal(wire[offset + 12], i);
          offset += 19;
        }
      }
      assert.equal(offset, wire.length);
      h.answer(reply(1, Array(6).fill(9000)));
      await pending;
    } else {
      await assert.rejects(pending, /Unverified HEVC response/);
      assert.equal(h.writes.length, 0);
    }
    assert.equal(h.fetches.filter(u => u.pathname.endsWith('/hevc-packets')).length, 6);
    assert.deepEqual(h.ranges, problem === 'bad packet' ? [] : Array(6).fill([16, 103]));
  });
}

test('paired seek reads only the missing sample and preserves exact decode order across non-prefix hits', async t => {
  const h = streaming(t);
  h.table.packets[5].seek = [0, 1, 3, 5];
  const encoded = Buffer.concat([0, 1, 3, 5].map(i => Buffer.from([i, 255, 255, 255, 255, 255, 255])));
  h.packets = () => new Response(encoded, { headers: { 'content-length': String(encoded.length) } });
  h.split = 4;
  const first = h.request(cameras(5));
  await h.decoding.promise;
  assert.equal(h.ranges.length, 0);
  h.answer(reply(1, Array(3).fill(5000)));
  await first;
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  const second = h.request(cameras(2, [5, 1]));
  await h.decoding.promise;
  assert.deepEqual(h.ranges, Array(3).fill([34, 40]));
  assert.equal(h.fetches.length, 9);
  const wire = Buffer.concat(h.writes);
  let pos = 12;
  for (let lane = 0; lane < 3; lane++) {
    pos += 8 + config.length;
    for (const i of [0, 1, 2, 3, 5]) {
      assert.equal(wire.readBigInt64LE(pos), BigInt(h.table.packets[i].pts));
      assert.equal(wire[pos + 12], i);
      pos += 19;
    }
  }
  assert.equal(wire.length, pos);
  h.answer(reply(2, Array(3).fill([5000, 1000, 4000]).flat()));
  await second;
});

test('multi-camera seeks keep up to 12 MiB per source and shed older bytes on playback or low memory', async t => {
  let free = 4 * 1024 ** 3;
  const memory = t.mock.method(os, 'freemem', () => free);
  if (process.availableMemory) t.mock.method(process, 'availableMemory', () => 4 * 1024 ** 3);
  t.after(() => { memory.mock.restore(); syncBuiltinESMExports(); });
  const h = fixture(t);
  const large = '/p/test/0.mov', size = of => of === large ? 2 * 1024 ** 2 : 7;
  const order = Array.from({ length: 7 }, (_, i) => i);
  h.index = url => {
    const n = size(url.searchParams.get('of'));
    return { ...h.table, order, bytes: order.length * n,
      packets: order.map(i => ({ pts: i * 33333, offset: i * n, size: n, key: true, seek: [i] })) };
  };
  h.packets = url => {
    const n = size(url.searchParams.get('of'));
    return new Response(Buffer.alloc(n, Number(url.searchParams.get('frame'))),
      { headers: { 'content-length': String(n) } });
  };
  h.head = url => new Response(null, { headers: {
    'content-length': String(order.length * size(url.pathname)), 'x-openfilm-media-id': track.identity,
  } });
  let serial = 0;
  async function load(index, expected, playback = false) {
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const tracks = cameras(index);
    if (playback) {
      // Reuse a small source on two tracks. The inactive large camera
      // still needs to release its extra samples on playback.
      tracks[0] = { ...tracks[0], of: tracks[1].of };
    }
    const start = h.fetches.length;
    const pending = h.request(tracks, index, undefined, undefined, playback ? 9 : undefined);
    await h.decoding.promise;
    const fresh = h.fetches.slice(start).filter(u => !u.pathname.endsWith('/hevc-index'));
    assert.equal(fresh.length, 3);
    assert.equal(fresh[0].pathname, expected);
    if (!playback) assert.equal(h.writes.find(b => b.length === size(large))[0], index);
    h.answer(reply(++serial, Array(3).fill(index * 33333)));
    await pending;
  }
  const read = '/p/test/__film/hevc-packets';
  for (const i of order) await load(i, read);
  await load(1, large); // 2..6 are more recent, but all six still fit.
  await load(0, read); // The seventh packet displaced 0.
  free = 1024 ** 3;
  await load(1, large);
  free = 4 * 1024 ** 3;
  await load(6, read); // 6 is gone after the low-memory seek.
  await load(5, read);
  await load(6, cameras(0)[1].of, true);
  await load(1, read);
});

test('the 4 MiB camera window evicts by last use and never skips a fresh server check', async t => {
  const h = fixture(t);
  const size = 1024 ** 2;
  h.table.bytes = 5 * size;
  h.table.packets = Array.from({ length: 5 }, (_, i) => ({
    pts: i, offset: i * size, size, key: true, seek: [i],
  }));
  h.packets = url => new Response(Buffer.alloc(size, Number(url.searchParams.get('frame'))),
    { headers: { 'content-length': String(size) } });
  const routes = [];
  let serial = 0;
  for (const index of [0, 1, 2, 3, 0, 4, 0, 1]) {
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const pending = h.request([{ ...track, index }]);
    await h.decoding.promise;
    assert.equal(h.writes.at(-1)[0], index);
    routes.push(h.fetches.at(-1).pathname === track.of ? 'check' : 'read');
    h.answer(reply(++serial, [index]));
    await pending;
  }
  assert.deepEqual(routes, ['read', 'read', 'read', 'read', 'check', 'read', 'check', 'read']);
  assert.equal(h.fetches.length, routes.length + 1);
});

for (const scenario of ['jump', 'continuous', 'incomplete']) {
  test('compressed dependency retention, eviction and revision checks on ' + scenario + ' seeks', async t => {
    const h = fixture(t), size = 1024 ** 2;
    h.table.bytes = 6 * size;
    h.table.packets = [[0], [0, 1], [0, 1, 2], [0, 1, 2, 3], [4], [4, 5]].map((seek, i) => ({
      pts: i * 33333 + (i >= 4 && scenario !== 'continuous' ? 500000 : 0),
      offset: i * size, size, key: seek.length === 1, seek,
    }));
    if (scenario === 'incomplete') delete h.table.packets[5].seek;
    let revision = 0;
    h.packets = url => {
      const plan = h.table.packets[Number(url.searchParams.get('frame'))].seek;
      const tail = plan.slice(Number(url.searchParams.get('skip')));
      const bytes = Buffer.concat(tail.map(i => Buffer.alloc(size, i + revision)));
      return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
    };
    h.range = (url, options) => {
      // Without dependency priority the first packet is evicted. On
      // jumps, retain that prefix and read just the contiguous tail.
      const i = scenario === 'jump' ? 3 : 0;
      const span = i * size + '-' + ((i + 1) * size - 1);
      assert.equal(options.headers.Range, 'bytes=' + span);
      return new Response(Buffer.alloc(size, i + revision), { status: 206, headers: {
        'content-length': String(size), 'x-openfilm-media-id': h.table.identity,
        'content-range': 'bytes ' + span + '/' + h.table.bytes,
      } });
    };
    let serial = 0;
    const load = async index => {
      h.decoding = Promise.withResolvers();
      h.writes.length = 0;
      const pending = h.request([{ ...track, index, identity: h.table.identity }]);
      await h.decoding.promise;
      const payloads = h.writes.filter(b => b.length === size);
      assert.deepEqual(payloads.map(b => b[0]), h.table.packets[index].seek.map(i => i + revision));
      h.answer(reply(++serial, [h.table.packets[index].pts]));
      await pending;
      return h.fetches.at(-1);
    };
    await load(3);
    await load(4);
    const back = await load(3);
    assert.equal(back.pathname, track.of);
    revision = 20;
    h.table.identity = 'b'.repeat(64);
    const changed = await load(3);
    assert.equal(changed.pathname, '/p/test/__film/hevc-packets');
    assert.equal(changed.searchParams.has('skip'), false);
    assert.equal(h.fetches.length, 6, 'each revision indexes once and each seek reads once');
  });
}

test('a completed HTTP body after preemption does not populate the compressed window', async t => {
  const h = fixture(t), stop = new AbortController();
  const response = h.packets;
  h.packets = url => { stop.abort(); return response(url); };
  assert.equal(await h.request([track], 1, undefined, stop.signal), false);
  assert.equal(h.writes.length, 0);
  h.packets = response;
  const pending = h.request();
  await h.decoding.promise;
  assert.equal(h.fetches.at(-1).searchParams.has('skip'), false);
  h.answer(reply(1, [pts[4]]));
  await pending;
});

test('forward bursts identify the exact revision and feed only proven future packets', async (t) => {
  for (const endOfGroup of [false, true]) {
    const h = streaming(t);
    const packets = h.table.packets;
    if (endOfGroup) {
      packets[7].key = true;
      packets[7].seek = [7];
      for (let i = 8; i < packets.length; i++) packets[i].seek = [7, i];
    }
    // Sample 6 needs an input outside the union. Skip it and append
    // the two later independent pictures (unless a RAP intervenes).
    packets[6].seek = [0, 1, 6];
    const pending = h.request(cameras(2, [3, 4, 5]), 25, scene);
    await h.decoding.promise;
    const wire = Buffer.concat(h.writes);
    const expected = endOfGroup ? [0, 2, 3, 4, 5] : [0, 2, 3, 4, 5, 7, 8];
    let pos = 12 + 3 * 64 * 4;
    for (let lane = 0; lane < 3; lane++) {
      assert.equal(wire.readUInt32LE(pos), 0xc0000004);
      pos += 4 + 4 * 8;
      assert.equal(wire.readUInt32LE(pos), config.length);
      assert.equal(wire.readUInt32LE(pos + 4), expected.length);
      pos += 8;
      assert.equal(wire.subarray(pos, pos + 32).toString('hex'), track.identity);
      pos += 32;
      for (const i of expected) {
        assert.equal(wire.readUInt16LE(pos), i);
        pos += 2;
      }
      assert.deepEqual([...wire.subarray(pos, pos + expected.length)],
        [15, 1, 2, 4, 8, 0, 0].slice(0, expected.length));
      pos += expected.length + config.length;
      for (const i of expected) {
        assert.equal(wire[pos + 12], i);
        pos += 19;
      }
    }
    assert.equal(pos, wire.length);
    h.answer(reply(1, [1000, 2000, 3000, 5000]));
    await pending;
    assert.equal(h.sends.length, 4);
  }
});

test('a forward burst can enter one self-contained RAP, never skip an intervening key', async (t) => {
  for (const skip of [false, true]) {
    const h = streaming(t);
    const packets = h.table.packets;
    packets[8].key = true;
    packets[8].seek = [8];
    for (let i = 9; i < packets.length; i++) packets[i].seek = [8, i];
    if (skip) packets[7].key = true;
    const pending = h.request(cameras(6, [8, 9, 10]), 25, scene);
    if (skip) {
      await assert.rejects(pending);
      assert.equal(h.writes.length, 0);
      continue;
    }
    await h.decoding.promise;
    const wire = Buffer.concat(h.writes);
    const at = 12 + 3 * 64 * 4;
    assert.equal(wire.readUInt32LE(at), 0xc0000004);
    const ids = at + 4 + 4 * 8 + 8 + 32;
    assert.deepEqual(
      Array.from({ length: 7 }, (_, i) => wire.readUInt16LE(ids + i * 2)),
      [0, 6, 8, 9, 10, 11, 12]
    );
    h.answer(reply(1, [6000, 8000, 9000, 10000]));
    await pending;
  }
});

test('reverse windows keep increasing AU order across exactly one verified boundary', async t => {
  for (const mode of ['valid', 'skip', 'turn', 'dependent']) {
    const h = streaming(t);
    const packets = h.table.packets;
    Object.assign(packets[8], { key: true, seek: [8] });
    for (let i = 9; i < packets.length; i++) packets[i].seek = [8, i];
    if (mode === 'skip') packets[6].key = true;
    if (mode === 'dependent') packets[8].seek = [0, 8];
    const pending = h.request(cameras(10, mode === 'turn' ? [9, 6, 7] : [9, 7, 6]), 25, scene);
    if (mode !== 'valid') {
      await assert.rejects(pending);
      assert.equal(h.writes.length, 0);
      continue;
    }
    await h.decoding.promise;
    const wire = Buffer.concat(h.writes);
    const at = 12 + 3 * 64 * 4;
    const ids = at + 4 + 4 * 8 + 8 + 32;
    assert.equal(wire.readUInt32LE(at), 0xc0000004);
    assert.equal(wire.readUInt32LE(ids - 36), 6);
    assert.deepEqual(Array.from({ length: 6 }, (_, i) => wire.readUInt16LE(ids + i * 2)), [0, 6, 7, 8, 9, 10]);
    assert.deepEqual([...wire.subarray(ids + 12, ids + 18)], [12, 8, 4, 3, 2, 1]);
    h.answer(reply(1, [10000, 9000, 7000, 6000]));
    await pending;
  }
});

// Leave a large hole in one validated camera index without allocating
// its padding. Every seven-byte sample still carries its own ordinal.
function sparseMovie(t, split) {
  const h = streaming(t);
  const gap = 2 * 1024 ** 2;
  h.table.bytes += gap;
  for (const p of h.table.packets.slice(split)) p.offset += gap;
  h.range = (_, options) => {
    const [lo, hi] = options.headers.Range.slice(6).split('-').map(Number);
    h.ranges.push([lo, hi]);
    const bytes = Buffer.alloc(hi - lo + 1);
    for (const [i, p] of h.table.packets.entries())
      if (p.offset >= lo && p.offset <= hi) bytes[p.offset - lo] = i;
    return new Response(bytes, { status: 206, headers: {
      'content-range': 'bytes ' + lo + '-' + hi + '/' + h.table.bytes,
      'content-length': String(bytes.length), 'x-openfilm-media-id': track.identity,
    } });
  };
  return h;
}

for (const mode of ['single', 'paired', 'busy', 'malformed']) {
  test('pack reverse outputs by their checked chains without changing masks: ' + mode, async t => {
    const h = sparseMovie(t, 8);
    const packets = h.table.packets;
    const ids = [0, 4, 6, 10, 12];
    const pair = mode !== 'single';
    packets[12].seek = pair ? [0, 4, 12] : ids;
    if (pair) packets[10].seek = [0, 6, 10];
    h.split = 3;
    h.packets = url => {
      assert.equal(url.searchParams.get('frame'), pair ? '10' : '12');
      assert.equal(url.searchParams.get('through'), pair ? '12' : null);
      assert.equal(url.searchParams.get('skip'), null);
      assert.equal(url.searchParams.get('identity'), track.identity);
      if (mode === 'busy') return new Response(null, { status: 204 });
      const body = Buffer.concat(ids.map(i => Buffer.alloc(7, i)));
      const length = body.length - Number(mode === 'malformed');
      return new Response(body, { headers: { 'content-length': String(length) } });
    };
    const pending = h.request(cameras(12, [10, 6, 4]), 37, scene);
    if (mode === 'malformed') {
      await assert.rejects(pending, /Unverified HEVC response/);
      assert.equal(h.writes.length, 0);
      assert.equal(h.ranges.length, 0);
      return;
    }
    await h.decoding.promise;
    assert.equal(h.fetches.filter(u => u.pathname.endsWith('/hevc-packets')).length, 3);
    assert.equal(h.ranges.length, mode === 'busy' ? 6 : 0);
    const wire = Buffer.concat(h.writes);
    let at = 12 + 3 * 64 * 4;
    for (let lane = 0; lane < 3; lane++) {
      at += 12 + 4 * 8 + 32;
      assert.deepEqual(ids.map((_, i) => wire.readUInt16LE(at + i * 2)), ids);
      at += 2 * ids.length;
      assert.deepEqual([...wire.subarray(at, at + ids.length)], pair ? [15, 9, 6, 2, 1] : [15, 9, 5, 3, 1]);
      at += ids.length + config.length;
      for (const i of ids) {
        assert.equal(wire.readBigInt64LE(at), BigInt(packets[i].pts));
        assert.equal(wire[at + 12], i);
        at += 19;
      }
    }
    assert.equal(wire.length, at);
    h.answer(reply(1, [12000, 10000, 6000, 3000]));
    await pending;
  });
}

test('a resident target can use an earlier packed chain with cached prefix and interior samples', async t => {
  const h = sparseMovie(t, 8);
  h.table.packets[9].seek = [0, 5, 9];
  h.table.packets[8].seek = [0, 4, 5, 6, 8];
  const first = h.request(cameras(12, [11, 10, 9]), 25, scene);
  await h.decoding.promise;
  h.answer(reply(1, [12000, 11000, 10000, 9000]));
  await first;
  h.decoding = Promise.withResolvers();
  h.ranges.length = h.writes.length = 0;
  h.packets = url => {
    assert.equal(url.searchParams.get('frame'), '8');
    assert.equal(url.searchParams.get('skip'), '1');
    // Byte 255 is part of the packed reply but must not replace cached 5.
    const data = Buffer.concat([4, 255, 6, 8].map(i => Buffer.alloc(7, i)));
    return new Response(data, { headers: { 'content-length': String(data.length) } });
  };
  h.split = 5;
  const second = h.request(cameras(12, [8, 6, 4]), 26, scene);
  await h.decoding.promise;
  assert.equal(h.ranges.length, 0);
  assert.equal(h.fetches.filter(u => u.pathname.endsWith('/hevc-packets')).length, 3);
  const wire = Buffer.concat(h.writes);
  const at = 12 + 3 * 64 * 4 + 12 + 4 * 8 + 32 + 6 * 3 + config.length;
  assert.deepEqual(Array.from({ length: 6 }, (_, i) => wire[at + i * 19 + 12]), [0, 4, 5, 6, 8, 12]);
  h.answer(reply(2, [12000, 8000, 6000, 3000]));
  await second;
});

for (const stale of [false, true]) {
  test('six reverse lanes skip a 2 MiB gap at a second RAP, stale second range=' + stale, async t => {
    const h = sparseMovie(t, 8);
    const packets = h.table.packets;
    Object.assign(packets[8], { key: true, seek: [8] });
    for (let i = 9; i < packets.length; i++) packets[i].seek = [8, i];
    const start = packets[8].offset;
    const read = h.range;
    h.range = (url, options) => {
      const response = read(url, options);
      if (stale && url.pathname.endsWith('/5.mov') && options.headers.Range.startsWith('bytes=' + start + '-'))
        response.headers.set('x-openfilm-media-id', 'b'.repeat(64));
      return response;
    };
    h.split = 3;
    const layers = cameras(10, [], 6).map((_, lane) => {
      const layer = scene[0].slice();
      layer[60] = lane;
      return layer;
    });
    const pending = h.request(cameras(10, [9, 7, 6], 6), 25, layers);
    if (stale) {
      await assert.rejects(pending, /Unverified HEVC response/);
      assert.equal(h.writes.length, 0);
      return;
    }
    await h.decoding.promise;
    assert.deepEqual(h.ranges, Array.from({ length: 6 }, () => [
      [16, packets[7].offset + 6], [start, packets[10].offset + 6],
    ]).flat());
    const wire = Buffer.concat(h.writes);
    let pos = 12 + 6 * 64 * 4;
    for (let lane = 0; lane < 6; lane++) {
      pos += 4 + 4 * 8 + 8 + 32 + 6 * 3 + config.length;
      for (const i of [0, 6, 7, 8, 9, 10]) {
        assert.equal(wire.readBigInt64LE(pos), BigInt(packets[i].pts));
        assert.equal(wire[pos + 12], i);
        pos += 19;
      }
    }
    assert.equal(pos, wire.length);
    h.answer(reply(1, [10000, 9000, 7000, 6000]));
    await pending;
  });
}

async function afterBurst(h, cancelled, index) {
  const stop = new AbortController();
  const first = h.request(cameras(2, [3, 4, 1]), 11, scene, stop.signal);
  await h.decoding.promise;
  if (cancelled) stop.abort();
  else {
    h.answer(reply(1, [1000, 2000, 3000, 4000]));
    await first;
  }
  h.decoding = Promise.withResolvers();
  h.writes.length = 0;
  const pending = h.request(cameras(index), 12, scene, undefined, undefined, true);
  if (cancelled) {
    h.answer('ERR 1 800704C7');
    assert.equal(await first, false);
  }
  await h.decoding.promise;
  return { wire: Buffer.concat(h.writes), pending };
}

test('single, paired and triple returns keep verified dependency masks after a burst', async t => {
  const h = streaming(t);
  const { pending } = await afterBurst(h, false, 5);
  h.answer(reply(2, [5000]));
  await pending;
  for (const [serial, ids] of [[3, [4, 3]], [4, [2, 3, 4]], [5, [3]]]) {
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const request = h.request(cameras(ids[0], ids.slice(1)), serial + 20, scene);
    await h.decoding.promise;
    const wire = Buffer.concat(h.writes);
    assert.equal(wire.readUInt32LE(8), 0x50000003);
    const at = 12 + 3 * 64 * 4;
    const n = ids.length;
    assert.equal(wire.readUInt32LE(at), 0xc0000000 + n);
    const data = at + 12 + 8 * n;
    assert.equal(wire.readUInt32LE(data - 4), n + 1);
    const masks = data + 32 + 2 * (n + 1);
    assert.deepEqual([...wire.subarray(masks, masks + n + 1)],
      [(1 << n) - 1, ...[...ids].sort((a, b) => a - b).map(i => 1 << ids.indexOf(i))]);
    h.answer(reply(serial, ids.map(i => h.table.packets[i].pts)));
    await request;
  }
});

test('a preempted burst can release through independent checked ranges on packed saturation', async t => {
  const h = sparseMovie(t, 12);
  h.table.packets[12].seek = [0, 8, 12];
  h.packets = () => new Response(null, { status: 204 });
  const { wire, pending } = await afterBurst(h, true, 12);
  assert.equal(wire.readUInt32LE(8), 0x50000003);
  assert.equal(h.fetches.filter(u => u.pathname.endsWith('/hevc-packets')).length, 3);
  const start = h.table.packets[12].offset;
  assert.deepEqual(h.ranges.slice(-6), Array.from({ length: 3 }, () => [[88, 94], [start, start + 6]]).flat());
  const sample = 12 + 3 * 64 * 4 + 20 + 32 + 9 + config.length + 12;
  assert.deepEqual([0, 19, 38].map(i => wire[sample + i]), [0, 8, 12]);
  h.answer(reply(2, [12000]));
  await pending;
});

for (const cancelled of [false, true]) {
  const state = cancelled ? 'cancelled' : 'complete';
  test('a sparse release keeps indexed ordinals with packed bytes after a ' + state + ' burst', async t => {
    const h = sparseMovie(t, 12);
    h.table.packets[12].seek = [0, 8, 12];
    h.packets = url => {
      assert.equal(url.searchParams.get('frame'), '12');
      assert.equal(url.searchParams.get('identity'), track.identity);
      assert.equal(url.searchParams.get('skip'), '1');
      const data = Buffer.concat([Buffer.alloc(7, 8), Buffer.alloc(7, 12)]);
      return new Response(data, { headers: { 'content-length': String(data.length) } });
    };
    h.split = 5;
    const { wire, pending } = await afterBurst(h, cancelled, 12);
    assert.equal(wire.readUInt32LE(8), 0x50000003);
    assert.equal(h.fetches.filter(u => u.pathname.endsWith('/hevc-packets')).length, 3);
    const ids = 12 + 3 * 64 * 4 + 20 + 32;
    assert.deepEqual([0, 2, 4].map(i => wire.readUInt16LE(ids + i)), [0, 8, 12]);
    const sample = ids + 9 + config.length + 12;
    assert.deepEqual([0, 19, 38].map(i => wire[sample + i]), [0, 8, 12]);
    h.answer(reply(2, [12000]));
    await pending;
  });
  test('a single composite can use indexed pictures after a ' + state + ' burst', async t => {
    const h = streaming(t);
    const { wire, pending } = await afterBurst(h, cancelled, 5);
    assert.equal(wire.readUInt32LE(8), 0x50000003);
    const at = 12 + 3 * 64 * 4;
    assert.equal(wire.readUInt32LE(at), 0xc0000001);
    assert.equal(wire.readBigInt64LE(at + 4), 5000n);
    assert.equal(wire.readUInt32LE(at + 16), 2);
    assert.equal(wire.readUInt16LE(at + 52), 0);
    assert.equal(wire.readUInt16LE(at + 54), 5);
    assert.deepEqual([...wire.subarray(at + 56, at + 58)], [1, 1]);
    h.answer(reply(2, [5000]));
    await pending;
  });

  test('one oversized span retains the ordinary wire but only that lane needs packing after a ' + state + ' burst', async t => {
    const h = streaming(t);
    const wide = structuredClone(h.table);
    const gap = 13 * 1024 ** 2;
    wide.bytes += gap;
    for (const p of wide.packets.slice(12)) p.offset += gap;
    h.index = url => url.searchParams.get('of') === '/p/test/1.mov' ? wide : h.table;
    const read = h.range;
    h.range = (url, options) => {
      const r = read(url, options);
      if (url.pathname === '/p/test/1.mov')
        r.headers.set('content-range', r.headers.get('content-range').replace(/\/\d+$/, '/' + wide.bytes));
      return r;
    };
    h.packets = url => {
      assert.equal(url.searchParams.get('of'), '/p/test/1.mov');
      assert.equal(url.searchParams.get('frame'), '12');
      assert.equal(url.searchParams.get('skip'), '1');
      return new Response(Buffer.alloc(7, 12), { headers: { 'content-length': '7' } });
    };
    const { wire, pending } = await afterBurst(h, cancelled, 12);
    assert.equal(wire.readUInt32LE(8), 0x40000003);
    assert.equal(h.fetches.filter(u => u.pathname.endsWith('/hevc-packets')).length, 1);
    assert.deepEqual(h.ranges.slice(-2), [[124, 130], [124, 130]]);
    h.answer(reply(2, [12000]));
    await pending;
    assert.equal(h.sends.at(-1).pts, 12000);
  });
}

test('a trailing CRA may prime a release only when its leading picture needs it', async t => {
  const h = streaming(t);
  const p = h.table.packets;
  Object.assign(p[5], { key: true, seek: [5], pts: 8000 });
  Object.assign(p[6], { seek: [0, 5, 6], pts: 6000 });
  const pending = h.request(cameras(2, [3, 4, 1]), 25, scene);
  await h.decoding.promise;
  const wire = Buffer.concat(h.writes);
  const at = 12 + 3 * 64 * 4 + 4 + 4 * 8;
  assert.equal(wire.readUInt32LE(at + 4), 7);
  const ids = at + 8 + 32;
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => wire.readUInt16LE(ids + i * 2)), [0, 1, 2, 3, 4, 5, 6]);
  h.answer(reply(1, [1000, 2000, 3000, 4000]));
  await pending;
});

for (const failAgain of [false, true]) test('only one retry of an unpublished composite seek on a drained decoder error, persistent=' + failAgain, async t => {
  const h = streaming(t);
  const { pending } = await progressiveBurst(h);
  const reads = h.fetches.length;
  h.decoding = Promise.withResolvers();
  h.answer('ERR 1 80004005:decode');
  await h.decoding.promise;
  assert.equal(h.writes[0].readUInt32LE(4), 2);
  assert.equal(h.imports.length, 0);
  assert.equal(h.fetches.length, reads);
  if (failAgain) {
    h.answer('ERR 2 80004005:decode');
    await assert.rejects(pending);
    assert.equal(h.imports.length, 0);
    assert.equal(h.writes.filter(buf => buf.toString('ascii', 0, 4) === 'OFP1').length, 1);
  } else {
    h.answer(reply(2, burstPts));
    await pending;
    assert.deepEqual(h.sends.map(m => m.pts), burstPts);
  }
});

for (const [code, published] of [['80004005:decode', true], ['80004005:fence', false], ['80004005', false]]) {
  test('never replay a published or unconfirmed failed seek ' + code, async t => {
    const h = streaming(t);
    const { pending } = await progressiveBurst(h);
    if (published) h.answer(part);
    h.answer('ERR 1 ' + code);
    await assert.rejects(pending);
    assert.equal(h.writes.length, 0);
    assert.equal(h.imports.length, Number(published));
  });
}

test('a six-camera cut evicts only the replaced camera and rechecks each hot revision', async t => {
  const h = fixture(t);
  const tracks = cameras(4, [], 7).map((tr, i) => ({ ...tr, identity: String(i + 1).repeat(64) }));
  const scene = Array.from({length: 6}, (_, i) => {
    const row = Array(64).fill(0);
    row[60] = i;
    return row;
  });
  h.table.bytes = 128;
  h.table.packets.forEach((packet, i) => { packet.offset = i * 7; });
  const id = path => tracks.find(tr => tr.of === path).identity;
  h.head = url => new Response(null, { headers: { 'x-openfilm-media-id': id(url.pathname) } });
  h.index = url => ({ ...h.table, identity: id(url.searchParams.get('of')) });
  let serial = 0;
  async function batch(camera) {
    h.decoding = Promise.withResolvers();
    const pending = h.request([...tracks.slice(0, 5), tracks[camera]], ++serial, scene);
    await Promise.race([h.decoding.promise, pending]);
    h.answer(reply(serial, [pts[4]]));
    await pending;
    h.imports.at(-1).allReferencesReleased();
  }
  await batch(5);
  await batch(5);
  const start = h.fetches.length;
  for (let i = 0; i < 7; i++) await batch(6);
  const requests = h.fetches.slice(start);
  const indexes = requests.filter(u => u.pathname.endsWith('/hevc-index'))
    .map(u => tracks.findIndex(tr => tr.of === u.searchParams.get('of')));
  const cold = requests.filter(u => u.pathname.endsWith('/hevc-packets') && !u.searchParams.has('skip')).length;
  const heads = requests.filter(u => u.pathname.endsWith('.mov')).length;
  assert.deepEqual(indexes, [6]);
  assert.equal(cold, 1);
  assert.equal(heads + cold, 42);
});

test('long-file packets use source ordinals over HTTP and page-local OFP1 identities on reversals', async t => {
  const h = sparseMovie(t, 8);
  const ids = [0, 4, 6, 10, 12];
  h.table.packets[12].seek = ids;
  let first, serial = 0;
  h.index = url => {
    assert.equal(+url.searchParams.get('frame'), first + 12);
    return { ...h.table, segment: { first, total: 8500 } };
  };
  h.packets = url => {
    assert.equal(+url.searchParams.get('frame'), first + 12);
    assert.equal(url.searchParams.get('identity'), track.identity);
    const body = Buffer.concat(ids.map(i => Buffer.alloc(7, i)));
    return new Response(body, { headers: { 'content-length': String(body.length) } });
  };
  const sources = [];
  for (first of [4096, 8192, 4096]) {
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const pending = h.request(cameras(first + 12, [first + 10, first + 6, first + 4]), ++serial, scene);
    await Promise.race([h.decoding.promise, pending]);
    const wire = Buffer.concat(h.writes);
    const pos = 12 + 3 * 64 * 4 + 12 + 4 * 8;
    sources.push(wire.subarray(pos, pos + 32).toString('hex'));
    assert.deepEqual(ids.map((_, i) => wire.readUInt16LE(pos + 32 + 2 * i)), ids);
    h.answer(reply(serial, [12000, 10000, 6000, 3000]));
    await pending;
  }
  assert.notEqual(sources[0], sources[1]);
  assert.equal(sources[0], sources[2]);
  assert.notEqual(sources[0], track.identity);
  const graphs = h.fetches.filter(url => url.pathname.endsWith('/hevc-index'));
  assert.equal(graphs.length, 6, 'three cameras only fetch two page graphs on an A-B-A reversal');
  assert.equal(h.fetches.length - graphs.length, 9, 'all three reads on each camera still verify the source');
});

test('an out-of-range segment is refused before any sample or native read', async t => {
  const h = fixture(t);
  h.table.segment = { first: 4096, total: 4099 };
  await assert.rejects(h.request([{ ...track, index: 4098 }]));
  assert.equal(h.fetches.length, 1);
  assert.equal(h.writes.length, 0);
});

test('a single camera crossing its page restarts all stream cursors as required by Clock::plan', async t => {
  const h = streaming(t);
  h.index = url => {
    const lane = url.searchParams.get('of');
    const frame = +url.searchParams.get('frame');
    if (lane === '/p/test/0.mov' && frame === 4096)
      return { ...h.table, segment: { first: 4096, total: 8500 }, packets: [h.table.packets[0]], order: [0] };
    return { ...h.table, segment: { first: 4096, total: 8500 } };
  };
  for (const [i, frame] of [4096, 4098].entries()) {
    h.decoding = Promise.withResolvers();
    h.writes.length = 0;
    const pending = h.request(cameras(frame), i + 1, undefined, undefined, 401);
    await Promise.race([h.decoding.promise, pending]);
    const bytes = Buffer.concat(h.writes);
    let pos = 12;
    for (let lane = 0; lane < 3; lane++) {
      assert.ok(bytes.readUInt32LE(pos) & 1, 'every camera starts at a verified RAP');
      const count = bytes.readUInt32LE(pos + 20);
      pos += 24 + config.length + count * 19;
    }
    assert.equal(pos, bytes.length);
    h.answer(reply(i + 1, Array(3).fill(i * 1000)));
    await pending;
  }
});

for (const change of ['none', 'revision', 'offset', 'pts']) {
  test('a page crossing only reuses identical compressed samples, change=' + change, async t => {
    const h = fixture(t);
    const reused = change === 'none';
    const first = 4096, key = first + 2;
    const packet = i => ({ pts: i * 1000, offset: 16 + i * 7, size: 7, key: true, seek: [i] });
    const prior = [0, 1, 2].map(packet);
    const next = [{ ...packet(2), seek: [0] }, { ...packet(3), key: false, seek: [0, 1] }];
    if (change === 'offset') next[0].offset--;
    if (change === 'pts') next[0].pts++;
    const identity = change === 'revision' ? 'b'.repeat(64) : track.identity;
    h.index = url => +url.searchParams.get('frame') === key
      ? { ...h.table, bytes: 128, segment: { first, total: 8500 }, packets: prior }
      : { ...h.table, bytes: 128, segment: { first: key, total: 8500 }, packets: next, identity };
    const packed = [];
    h.packets = url => {
      const frame = +url.searchParams.get('frame');
      packed.push(frame);
      assert.equal(url.searchParams.get('skip'), null);
      const data = frame === key ? samples[2] : Buffer.concat([samples[0], samples[3]]);
      return new Response(data, { headers: { 'content-length': String(data.length) } });
    };
    h.range = (url, { headers }) => {
      assert.equal(headers.Range, 'bytes=37-43');
      assert.equal(url.pathname, track.of);
      return new Response(samples[3], { status: 206, headers: {
        'content-length': '7', 'content-range': 'bytes 37-43/128', 'x-openfilm-media-id': identity,
      } });
    };
    for (const id of [1, 2]) {
      h.decoding = Promise.withResolvers();
      h.writes.length = 0;
      const pending = h.request([{ ...track, index: key + id - 1, identity: id === 1 ? track.identity : identity }]);
      await Promise.race([h.decoding.promise, pending]);
      const data = h.writes.filter(b => b.length === 7);
      assert.deepEqual(data, id === 1 ? [samples[2]] : [samples[reused ? 2 : 0], samples[3]]);
      h.answer(reply(id, [id === 1 ? 2000 : 3000]));
      await pending;
      h.imports.at(-1).allReferencesReleased();
    }
    assert.deepEqual(packed, reused ? [key] : [key, key + 1]);
    assert.equal(h.fetches.length, 4, 'every page change includes a fresh media revision check');
  });
}
