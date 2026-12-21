import assert from 'node:assert/strict';
import childProcess, { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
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

function fixture(t) {
  const table = {
    identity: track.identity, selective: true, width: 3840, height: 2160, rotation: 90,
    description: config.toString('base64'),
    packets: pts.map((stamp, i) => ({ pts: stamp, size: samples[i].length, key: i === 0, seek: i === 4 ? seek : [0] })),
  };
  const h = {
    table, frame: { url: folder + 'film.html?load=1' }, fetches: [], writes: [], imports: [], sends: [],
    decoding: Promise.withResolvers(), packets: () => new Response(packed, { headers: { 'content-length': String(packed.length) } }),
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, new URL(folder).origin);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    h.fetches.push(url);
    if (url.pathname === '/p/test/__film/hevc-index') return Response.json(table);
    assert.equal(url.pathname, '/p/test/__film/hevc-packets');
    return h.packets();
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
      if (bytes.toString('ascii', 0, 4) === 'OFP1' && bytes.readUInt32LE(8)) h.decoding.resolve();
    });
    child.stdin.on('finish', () => {
      child.exitCode = 0;
      child.stdout.end();
      child.emit('exit', 0);
    });
    return child;
  });
  t.after(() => { h.engine?.close(); mock.mock.restore(); syncBuiltinESMExports(); });
  syncBuiltinESMExports();
  assert.equal(spawn, mock, 'the native launcher must be replaced before any request');
  const sharedTexture = {
    importSharedTexture(options) {
      const texture = { ...options, releases: 0, release() { this.releases++; } };
      h.imports.push(texture);
      return texture;
    },
    async sendSharedTexture({ frame, importedSharedTexture }, meta) {
      assert.equal(frame, h.frame);
      assert.equal(importedSharedTexture, h.imports[h.sends.length]);
      h.sends.push(meta);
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
  h.request = (tracks = [track], id = 91) => h.engine.request(h.frame, id, tracks, folder);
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

test('only metadata can be reused across seeks and a new file revision reloads the table', async t => {
  const h = fixture(t);
  for (const id of [1, 2, 3]) {
    if (id === 3) h.table.identity = 'b'.repeat(64);
    h.decoding = Promise.withResolvers();
    const pending = h.request([{ ...track, identity: h.table.identity }], 100 + id);
    await h.decoding.promise;
    h.answer(reply(id, [pts[4]]));
    await pending;
    h.imports.at(-1).allReferencesReleased();
    assert.deepEqual(Object.fromEntries(h.fetches.at(-1).searchParams), {
      of: track.of, identity: h.table.identity, frame: '4',
    });
  }
  assert.deepEqual(h.fetches.map(u => u.pathname.split('-').at(-1)), ['index', 'packets', 'packets', 'index', 'packets']);
});

for (const refs of [[2], [1, 1], [4], [1, 0, 3]]) {
  test('reject unverified or ambiguous references before reading samples ' + JSON.stringify(refs), async t => {
    const h = fixture(t);
    await assert.rejects(h.request([{ ...track, refs }]));
    assert.equal(h.fetches.length, 1);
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
