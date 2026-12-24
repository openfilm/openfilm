import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { startPages } from 'openfilm/kernel/server/pages';
import { hevcPreviewIndex, hevcPreviewIndexes } from './hevc-preview-index.mjs';
import { hevcPrefix } from './hdr-compositor.mjs';
import { seekPage } from './hevc-preview-playback.mjs';
import { serve } from './host.mjs';

// These open-GOP samples require x265's Main 10 encoder. An 8-bit build silently converts the input.
const x265 = spawnSync('ffmpeg', ['-hide_banner', '-h', 'encoder=libx265'], { encoding: 'utf8', windowsHide: true });
const skip = !x265.stdout?.includes('yuv420p10le') && 'requires 10-bit libx265';
const ff = (args, input) =>
  execFileSync('ffmpeg', ['-v', 'error', '-threads', '2', '-filter_threads', '1', ...args], { input, windowsHide: true });

function fixture(t, size = '256x144', frames = 30) {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-hevc-index-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'open.mp4');
  ff([
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${size}:rate=30:duration=${Math.ceil(frames / 30)},format=yuv420p10le,` +
      'setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc',
    '-frames:v',
    String(frames),
    '-c:v',
    'libx265',
    '-preset',
    'ultrafast',
    '-x265-params',
    'log-level=error:pools=1:bframes=2:keyint=12:min-keyint=12:open-gop=1:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
    '-tag:v',
    'hvc1',
    '-color_range',
    'tv',
    '-colorspace',
    'bt2020nc',
    '-color_primaries',
    'bt2020',
    '-color_trc',
    'arib-std-b67',
    file,
  ]);
  return {
    file,
    data: readFileSync(file),
    save(bytes) {
      const path = join(dir, 'camera.mov');
      writeFileSync(path, bytes);
      return path;
    },
  };
}

function hashes(args, input) {
  return ff([...args, '-an', '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p10le', '-f', 'framemd5', '-'], input)
    .toString()
    .trim()
    .split('\n')
    .filter((line) => line.startsWith('0,'))
    .map((line) => line.split(',').at(-1).trim());
}

function annexB(data, { offset, size }) {
  const out = Buffer.from(data.subarray(offset, offset + size));
  for (let i = 0; i < size; ) {
    const length = out.readUInt32BE(i);
    out.writeUInt32BE(1, i);
    i += length + 4;
  }
  return out;
}

test('Studio resolves a camera pathname only within the project token that served the Film', { skip }, async (t) => {
  const { file, data } = fixture(t);
  const project = { id: 'film', path: dirname(file) };
  writeFileSync(join(project.path, 'camera 1.mov'), data);
  const pages = await startPages({
    port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project],
    sources: async () => [new URL('../server/film-pages.mjs', import.meta.url).href],
  });
  t.after(() => pages.close());
  const folder = pages.folderUrl(project);
  const of = new URL('camera 1.mov', folder).pathname;
  const query = (api, params = {}) => fetch(folder + '__film/hevc-' + api + '?' + new URLSearchParams({ of, ...params }));
  const response = await query('index');
  assert.equal(response.status, 200);
  const { identity, packets } = await response.json();
  const packet = await query('packets', { frame: 0, identity });
  assert.equal(packet.status, 200);
  assert.deepEqual(Buffer.from(await packet.arrayBuffer()), data.subarray(packets[0].offset, packets[0].offset + packets[0].size));
  for (const source of ['/p/another/open.mp4', '/open.mp4', of.replace('camera', '%2e%2e/camera')]) {
    assert.equal((await query('index', { of: source })).status, 404);
    assert.equal((await query('packets', { of: source, frame: 0, identity })).status, 404);
  }
});

test('the film host serves the requested decode list and rejects stale file identities', { skip }, async (t) => {
  const { file, data } = fixture(t);
  const site = await serve(dirname(file));
  try {
    const of = '/open.mp4';
    const query = (endpoint, args) => fetch(site.url + '/__film/hevc-' + endpoint + '?' + new URLSearchParams({ of, ...args }));
    const index = await (await query('index')).json();
    assert.equal(index.selective, true);
    assert.equal(index.revision, undefined);
    const { packets, identity } = index;
    const frame = packets.findIndex((p, i) => p.seek.length < i - p.start + 1);
    assert.ok(frame > 0);
    const expected = Buffer.concat(
      packets[frame].seek.map((j) => data.subarray(packets[j].offset, packets[j].offset + packets[j].size))
    );
    const response = await query('packets', { frame, identity });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
    assert.notEqual((await query('packets', { frame, identity: 'stale' })).status, 200);
    assert.notEqual((await query('packets', { frame: -1, identity })).status, 200);
    writeFileSync(file, data.subarray(0, -1));
    assert.notEqual((await query('packets', { frame, identity })).status, 200);
  } finally {
    await site.close();
  }
});

test(
  'sparse Main 10 random access reproduces native 10-bit pixels across CRA boundaries',
  { skip, timeout: 60000 },
  async (t) => {
    const { file, data } = fixture(t);
    const { packets, order, codec, description, width, height, rotation, duration } = await hevcPreviewIndex(file);
    assert.deepEqual([width, height, rotation, duration], [256, 144, 0, 1000000]);
    assert.match(codec, /^hvc1\.2\./);
    assert.equal(order.length, 30);
    assert.ok(packets.some((p, i) => packets.slice(p.start + 1, i).some((q) => q.key && q.pts > p.pts)));
    const expected = hashes(['-noautorotate', '-i', file]);
    assert.equal(expected.length, 30);
    const prefix = hevcPrefix(Buffer.from(description, 'base64'));
    let required = 0,
      full = 0;
    for (const [rank, i] of order.entries()) {
      const { pts, start, seek } = packets[i];
      assert.equal(pts, Math.round((rank * 1e6) / 30));
      assert.ok(packets[start].key && packets[start].pts <= pts);
      assert.equal(seek[0], start);
      assert.equal(seek.at(-1), i);
      const compressed = Buffer.concat([prefix, ...seek.map((j) => annexB(data, packets[j]))]);
      const got = hashes(['-f', 'hevc', '-i', 'pipe:0'], compressed);
      assert.deepEqual(
        got,
        order.filter((j) => seek.includes(j)).map((j) => expected[order.indexOf(j)]),
        'target ' + i
      );
      required += seek.length;
      full += i - start + 1;
    }
    assert.ok(required < full);
  }
);

// These fixtures are FFmpeg's ordinary nonfragmented file with the moov at
// EOF. Put optional QuickTime boxes after mdat without moving the samples.
function payload(bytes, type) {
  const i = bytes.indexOf(type, bytes.indexOf('moov'));
  assert.ok(i >= 4, type);
  return i + 4;
}
function append(bytes, extra, path) {
  const header = payload(bytes, path.at(-1)) - 8;
  const end = header + bytes.readUInt32BE(header);
  for (const name of path) {
    const at = payload(bytes, name) - 8;
    bytes.writeUInt32BE(bytes.readUInt32BE(at) + extra.length, at);
  }
  return Buffer.concat([bytes.subarray(0, end), extra, bytes.subarray(end)]);
}

test(
  'QuickTime signed composition offsets, zero terminator and rotation preserve the same clock',
  { skip },
  async (t) => {
    const { file, data, save } = fixture(t);
    const iso = await hevcPreviewIndex(file);
    const matrix = [0, 65536, 0, -65536, 0, 0, 144 * 65536, 0, 1 << 30];
    matrix.forEach((v, i) => data.writeInt32BE(v, payload(data, 'tkhd') + 40 + 4 * i));
    const edit = payload(data, 'elst') + 12;
    const offset = data.readInt32BE(edit);
    assert.ok(offset > 0);
    data.writeInt32BE(0, edit);
    const ctts = payload(data, 'ctts');
    for (let i = 0; i < data.readUInt32BE(ctts + 4); i++) {
      const p = ctts + 12 + 8 * i;
      data.writeInt32BE(data.readInt32BE(p) - offset, p);
    }
    const cslg = Buffer.alloc(32);
    cslg.writeUInt32BE(32, 0);
    cslg.write('cslg', 4);
    const tablePath = ['moov', 'trak', 'mdia', 'minf', 'stbl'];
    const signed = append(data, cslg, tablePath);
    const terminated = append(signed, Buffer.alloc(4), [...tablePath, 'stsd', 'hvc1']);
    const camera = await hevcPreviewIndex(save(terminated));
    assert.equal(camera.rotation, 90);
    assert.deepEqual(camera.packets, iso.packets);
    assert.deepEqual(camera.order, iso.order);
  }
);

test('only origin-aligned P010 crops and default chroma siting use the preview index', { skip }, async (t) => {
  // x265 pads this stream to 256 x 144. Move padding to another edge
  // without changing the visible dimensions or the compressed pictures.
  const { file } = fixture(t, '250x142');
  const remux = (params) => {
    const out = join(dirname(file), 'sps.mp4');
    ff(['-y', '-i', file, '-c:v', 'copy', '-tag:v', 'hvc1', '-bsf:v', 'hevc_metadata=' + params, out]);
    return hevcPreviewIndex(out);
  };
  const original = await hevcPreviewIndex(file);
  assert.deepEqual([original.width, original.height], [250, 142]);
  const valid = await remux('crop_right=6:crop_bottom=2:chroma_sample_loc_type=0');
  assert.deepEqual(valid.order, original.order);
  for (const params of [
    'crop_left=2:crop_right=4',
    'crop_top=2:crop_bottom=0',
    'chroma_sample_loc_type=1',
    'chroma_sample_loc_type=2',
  ]) assert.equal(await remux(params), null, params);
});

test('unsupported HDR metadata, edits, bad sample ranges and corrupt key frames fail closed', { skip }, async (t) => {
  const { file, data, save } = fixture(t);
  const { packets } = await hevcPreviewIndex(file);
  const corrupt = [
    (b) => b.writeInt32BE(-65536, payload(b, 'tkhd') + 40),
    (b) => b.writeUInt16BE(16, payload(b, 'colr') + 6),
    (b) => b.writeUInt8(1, payload(b, 'hvcC') + 1),
    (b) => b.writeUInt8(0, payload(b, 'hvcC') + 21),
    (b) => b.writeInt32BE(-1, payload(b, 'elst') + 12),
    (b) => b.writeUInt32BE(1, payload(b, 'stco') + 8),
    (b) => b.writeUInt32BE(0xffffffff, payload(b, 'stsz') + 8),
    (b) => b.writeUInt32BE(0xffffffff, payload(b, 'ctts') + 4),
    (b) => b.writeUInt32BE(0, payload(b, 'stts') + 12),
    (b) => b.writeUInt32BE(2, payload(b, 'stss') + 8),
    (b) => b.writeUInt32BE(0, payload(b, 'dref') + 16),
    (b) => b.writeUInt32BE(0xffffffff, packets[0].offset),
    (b) => b.writeUInt8(0, packets[0].offset + 5),
  ];
  for (const change of corrupt) {
    const b = Buffer.from(data);
    change(b);
    assert.equal(await hevcPreviewIndex(save(b)), null, String(change));
  }
  assert.equal(await hevcPreviewIndex(save(data.subarray(0, -3))), null);
  assert.deepEqual(readFileSync(file), data);
});

test('non-files, URL inputs and aborted index requests never start a decoder', async () => {
  for (const name of ['relative.mov', 'https://example.net/film.mp4', tmpdir()]) assert.equal(await hevcPreviewIndex(name), null);
  const reason = new Error('new seek');
  await assert.rejects(hevcPreviewIndex('ignored.mov', AbortSignal.abort(reason)), (e) => e === reason);
});

if (process.env.OPENFILM_SIX_HDR_PROJECT) test('six original HDR cameras have identical dependency plans on all backends', async (t) => {
  const modes = process.platform === 'win32' && process.arch === 'x64' ? ['rust-native', 'rust-wasm', 'js'] : ['rust-wasm', 'js'];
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

test('long open GOP pages retain global packet reads and the original 10-bit pixels across POC wraps', { skip, timeout: 60000 }, async (t) => {
  const { file, data } = fixture(t, '96x64', 4200);
  const project = { id: 'long', path: dirname(file) };
  const pages = await startPages({
    port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project],
    sources: async () => [new URL('../server/film-pages.mjs', import.meta.url).href],
  });
  t.after(() => pages.close());
  const folder = pages.folderUrl(project);
  const of = new URL('open.mp4', folder).pathname;
  const path = new URL('__film/hevc-index', folder + 'timelines/side/film.html');
  path.searchParams.set('of', of);
  const query = (endpoint, args) => fetch(new URL('hevc-' + endpoint + '?' +
    new URLSearchParams({ of, ...args }), path));
  const catalog = await (await fetch(path)).json();
  const lane = { path, index: catalog, signal: new AbortController().signal };
  assert.equal(catalog.paged, true);
  assert.equal(catalog.selective, false);
  const { packets, identity, order } = catalog;
  assert.equal(packets.length, 4200);
  const expected = hashes(['-noautorotate', '-i', file]);
  assert.equal(expected.length, packets.length);
  const prefix = hevcPrefix(Buffer.from(catalog.description, 'base64'));
  const leading = packets.findIndex((p, i) => i > 4096 &&
    packets.slice(p.start + 1, i).some(q => q.key && q.pts > p.pts));
  assert.ok(leading > 4096);
  assert.equal((await query('packets', { frame: leading, identity })).status, 204);
  for (const frame of [0, 511, 512, 4095, 4096, leading, 4199]) {
    const page = await (await query('index', { frame })).json();
    assert.equal(page?.selective, true, 'frame ' + frame);
    assert.equal(page.identity, identity);
    assert.ok(page.packets.length < 1024);
    const { first } = page.segment;
    const target = page.packets[frame - first];
    const seek = target.seek.map(i => i + first);
    await seekPage(lane, frame, lane.signal);
    assert.deepEqual(lane.index.packets[frame].seek, seek);
    assert.equal(seek[0], packets[frame].start);
    assert.equal(seek.at(-1), frame);
    const response = await query('packets', { frame, identity });
    assert.equal(response.status, 200);
    const raw = Buffer.concat(seek.map(i => data.subarray(packets[i].offset, packets[i].offset + packets[i].size)));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), raw);
    const compressed = Buffer.concat([prefix, ...seek.map(i => annexB(data, packets[i]))]);
    assert.deepEqual(hashes(['-f', 'hevc', '-i', 'pipe:0'], compressed),
      order.filter(i => seek.includes(i)).map(i => expected[order.indexOf(i)]));
  }
  for (const frame of [-1, 4200, 65536, '1.0']) assert.equal(await (await query('index', { frame })).json(), null);
  // Damage a non-RAP slice on the selected page. Decline sparse proof
  // while preserving the old full-GOP fallback and rejecting stale reads.
  data[packets[leading].offset + 4] |= 128;
  writeFileSync(file, data);
  assert.equal(await (await query('index', { frame: leading })).json(), null);
  assert.equal((await query('packets', { frame: leading, identity })).status, 204);
  assert.equal((await (await query('index')).json()).selective, false);
});

test('long-file page proofs reuse only the six most recent verified source tables per folder', { skip }, async t => {
  const { file, data } = fixture(t, '96x64', 4200);
  const build = hevcPreviewIndexes();
  const reference = await hevcPreviewIndex(file, undefined, 4096);
  const folder = dirname(file);
  const more = Array.from({ length: 6 }, (_, i) => join(folder, i + '.mov'));
  for (const name of more) writeFileSync(name, data);
  const catalog = await build(file);
  const sync = catalog.packets.findLast(p => p.key).offset;
  // The published catalog must not alias either the sample table or the
  // flags used to prove an inter picture on a subsequent cold page.
  catalog.packets.at(-1).offset = 0;
  catalog.order.reverse();
  for (const name of more.slice(0, 5)) assert.ok((await build(name))?.paged);
  const fd = await open(file);
  const prototype = Object.getPrototypeOf(fd);
  await fd.close();
  const reads = t.mock.method(prototype, 'read');
  const offsets = () => reads.mock.calls.map(c => c.arguments[3]);
  const inter = reference.packets.filter(p => p.seek && !p.key).map(p => p.offset);
  assert.deepEqual(await build(file, undefined, 4096), reference);
  assert.deepEqual(offsets(), inter, 'only the unverified inter headers in this page');
  assert.ok(reads.mock.calls.every(c => c.this.fd === -1));
  assert.ok((await build(more[5])).paged);
  reads.mock.resetCalls();
  assert.ok((await build(file, undefined, 511)).segment);
  assert.ok(!offsets().includes(0), 'the hot camera survived a cut');
  reads.mock.resetCalls();
  assert.ok((await build(more[0], undefined, 4096)).segment);
  assert.ok(offsets().includes(0), 'the oldest source rereads the container');
  reads.mock.resetCalls();
  assert.deepEqual(await hevcPreviewIndexes()(file, undefined, 4096), reference);
  assert.ok(offsets().includes(0), 'a second folder owns a separate cache');
  reads.mock.restore();
  data[sync + 4] |= 128;
  writeFileSync(file, data);
  assert.equal(await build(file, undefined, 4096), null, 'a changed key cannot use an old proof');
  assert.equal(await build(file), null, 'a changed key also invalidates the catalog');
});

test('a slow header does not hold the other seven reads and a failed page drains every slot', { skip, timeout: 15000 }, async t => {
  const { file } = fixture(t);
  const { packets } = await hevcPreviewIndex(file);
  const handle = await open(file);
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  const gate = Promise.withResolvers();
  t.after(() => gate.resolve());
  const ninth = Promise.withResolvers();
  const offsets = new Set(packets.map(p => p.offset));
  let first, active = 0, peak = 0;
  const read = prototype.read;
  t.mock.method(prototype, 'read', async function (...args) {
    const offset = args[3];
    if (!offsets.has(offset)) return read.apply(this, args);
    peak = Math.max(peak, ++active);
    try {
      if (offset === packets[0].offset) {
        first = this;
        await gate.promise;
      }
      if (offset === packets[8].offset) {
        ninth.resolve();
        throw Error('interrupted disk read');
      }
      return await read.apply(this, args);
    } finally {
      active--;
    }
  });
  const index = hevcPreviewIndex(file);
  try {
    await Promise.race([ninth.promise, index]);
    assert.equal(peak, 8);
    assert.ok(first.fd >= 0);
  } finally {
    gate.resolve();
  }
  assert.equal(await index, null);
  assert.equal(active, 0);
  assert.equal(first.fd, -1);
});
