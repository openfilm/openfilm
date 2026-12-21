import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { launch } from 'openfilm/browser';
import { acquireNvencSlot, NVENC_LIMIT } from 'openfilm/kernel/encoders';
import { metalParams } from './metal.mjs';
import { createPacketReader, createWindowsIndex, samplesFor, pictureInputs, pictureUV, decodeWindows } from './windows-pictures.mjs';
import { avcSamples } from './avc-samples.mjs';
import { encodeWindows, prepareWindows, readbackFrames } from './windows-compositor.mjs';

test('large AVC backgrounds only fetch packet ranges and recheck identity before feeding the same decoder', async () => {
  const samples = [100, 100 + 100 * 1024 ** 2].map((offset, i) => ({ offset, key: !i, pts: i, size: 5 }));
  assert.throws(() => samplesFor({ samples }, [0,1]), /too large/);
  const { offset, size, input } = samplesFor({ samples, width: 320, height: 180, description: '' }, [0,1], 512 * 1024 ** 2);
  const source = { src: 'clip.mp4', offset, size, identity: 'original' };
  const requests = [];
  let change = false, decoders = 0;
  const reader = runInNewContext('(' + createPacketReader.toString() + ')()', {
    atob, AbortController,
    async fetch(url, { headers }) {
      assert.equal(url, source.src);
      const range = headers.Range.replace('bytes=', '');
      requests.push(range);
      return new Response(Uint8Array.of(0,0,0,1,65), { status: 206, headers: {
        'content-length': '5', 'content-range': 'bytes ' + range + '/' + (offset + size),
        'x-openfilm-media-id': change && range !== '100-104' ? 'replaced' : source.identity,
      } });
    },
    EncodedVideoChunk: class { constructor({ timestamp }) { this.timestamp = timestamp; } },
    VideoDecoder: class {
      constructor({ output }) { this.output = output; this.decodeQueueSize = 0; decoders++; }
      configure() { this.state = 'configured'; }
      decode({ timestamp }) { this.output({ displayWidth: 320, displayHeight: 180, timestamp, close() {} }); }
      async flush() {}
      close() { this.state = 'closed'; }
    },
  });
  const video = await reader(input, source);
  for (const t of [0,1]) {
    assert.equal((await video.current()).timestamp, t);
    video.advance();
  }
  assert.equal(decoders, 1);
  assert.deepEqual(requests, ['100-104', '104857700-104857704']);
  change = true;
  const changed = await reader(input, source);
  try {
    await assert.rejects(async () => { await changed.current(); changed.advance(); await changed.current(); }, /source changed/);
  } finally { changed.close(); }
});

test('the first picture is available while the next range waits and closing aborts the read', async () => {
  const requests = [];
  let aborted = false, closed = 0;
  const reader = runInNewContext('(' + createPacketReader.toString() + ')()', {
    AbortController, atob,
    fetch(_url, { signal, headers }) {
      requests.push(headers.Range);
      if (requests.length > 1) return new Promise((_, reject) => {
        signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); }, { once: true });
      });
      return Promise.resolve(new Response(Uint8Array.of(0,0,0,1,65), { status: 206,
        headers: { 'content-length': '5', 'content-range': 'bytes 0-4/12000005', 'x-openfilm-media-id': 'v1' } }));
    },
    EncodedVideoChunk: class { constructor({ timestamp }) { this.timestamp = timestamp; } },
    VideoDecoder: class {
      constructor({ output }) { this.output = output; this.decodeQueueSize = 0; }
      configure() { this.state = 'configured'; }
      decode({ timestamp }) {
        this.output({ timestamp, displayWidth: 640, displayHeight: 360, close: () => closed++ });
      }
      close() { this.state = 'closed'; }
    },
  });
  const packets = [0, 3000000, 8000000].map((offset, pts) => ({ offset, pts, key: !pts, size: 5 }));
  const cursor = await reader({ packets, stamps: [0, 0, 1, 2], width: 640, height: 360, description: '' },
    { src: 'source/1', offset: 0, size: 12000005, identity: 'v1' });
  const first = await cursor.current();
  cursor.advance();
  assert.equal(await cursor.current(), first);
  assert.deepEqual(requests, ['bytes=0-4', 'bytes=3000000-3000004']);
  assert.equal(closed, 0);
  cursor.close();
  assert.equal(aborted, true);
  assert.equal(closed, 1);
});

test('Windows staging buffers fit at most four frames or 12 MiB, with a single UHD frame as the minimum', () => {
  assert.equal(readbackFrames(384, 216), 4);
  assert.equal(readbackFrames(1920, 1080), 4);
  assert.equal(readbackFrames(2560, 1440), 2);
  assert.equal(readbackFrames(3840, 2160), 1);
  assert.equal(readbackFrames(4096, 2160), 1);
});

test('AVC reads use VFR presentation time, keep decode order, and repeat the same frame across a hold', () => {
  const samples = [0, 125, 40, 90, 180, 300, 220, 270].map((pts, i) =>
    ({ offset: 50 + 20 * i, size: 18, pts, key: i % 4 === 0 }));
  const range = samplesFor({ samples }, [180, 219, 220, 220, 270, 300]);
  assert.deepEqual(range.input.stamps, [180, 180, 220, 220, 270, 300]);
  assert.deepEqual(range.input.packets.map(p => p.pts), [180, 300, 220, 270]);
  assert.deepEqual(range.input.packets.map(p => p.offset), [0, 20, 40, 60]);
  assert.equal(range.offset, 130);
  assert.equal(range.size, 78);
  assert.equal(samplesFor({ samples }, [39, 40, 90, 125, 179, 180]).offset, 50);
  for (const times of [[], [-1], [200, 10], [NaN]]) assert.throws(() => samplesFor({ samples }, times));
  assert.throws(() => samplesFor({ samples: samples.slice(1, 4) }, [90]));
});

test('Windows AVC admission and concurrent windows share one index, keeping the display order out of the wire format', async () => {
  const samples = [0, 125, 40, 90, 180, 300, 220, 270].map((pts, i) =>
    ({ offset: 50 + 20 * i, size: 18, pts, key: i % 4 === 0 }));
  const track = { width: 10, height: 10, description: 'config', revision: 'checked', samples };
  let reads = 0;
  const index = createWindowsIndex(async () => { reads++; return track; });
  const signal = new AbortController().signal;
  const layer = { movie: 0, fit: 'fill', params: [0, 0, 10, 10, 0, 0, 1, 1, 1] };
  const window = times => pictureInputs({ movies: [{ file: 'clip', times }], frames: times.map(() => [layer]) }, signal, index);
  const [checked, early] = await Promise.all([index.get('clip', signal), window([0, 39, 40, 90])]);
  const late = await window([219, 220, 270, 300]);
  assert.equal(reads, 1);
  assert.equal(await index.get('clip'), checked);
  assert.deepEqual([...checked.display], [0, 2, 3, 1, 4, 6, 7, 5]);
  for (const [result, times] of [[early, [0, 39, 40, 90]], [late, [219, 220, 270, 300]]]) {
    assert.deepEqual(result.ranges, [{ file: 'clip', ...samplesFor(track, times) }]);
    assert.equal('display' in result.ranges[0].input, false);
    assert.equal(result.ranges[0].revision, 'checked');
  }
  await assert.rejects(index.get('clip', AbortSignal.abort()), { name: 'AbortError' });
});

test('Windows AVC indexes evict cold sources, retry failed reads and never cache oversized descriptions', async () => {
  const track = { description: 'config', samples: [{ pts: 0 }] };
  let broken = true;
  const index = createWindowsIndex(async file => {
    if (file === 'broken' && broken) throw new Error('Unsupported AVC sample index');
    if (file === 'oversized') return { ...track, description: 'x'.repeat(2 * 1024 ** 2 + 1) };
    return track;
  });
  await assert.rejects(index.get('broken'), /Unsupported/);
  broken = false;
  const cold = await index.get('broken');
  const hot = await index.get('hot');
  for (let i = 0; i < 40; i++) {
    await index.get(String(i));
    assert.equal(await index.get('hot'), hot);
  }
  assert.notEqual(await index.get('broken'), cold);
  assert.notEqual(await index.get('oversized'), await index.get('oversized'));
  assert.equal(await index.get('hot'), hot);
});

test('Windows shares a GOP across cuts without changing layer order, timestamps or the reader budget', () => {
  const track = { width: 10, height: 10, samples: [0, 60, 20, 40, 80, 100].map((pts, i) =>
    ({ pts, key: i % 4 === 0, size: 20, offset: i * 20 })) };
  const tracks = new Map([['a', track], ['b', track]]);
  const layer = movie => ({ movie, fit: 'fill', params: [0, 0, 10, 10, 0, 0, 1, 1, 1] });
  const cut = (time, gap = 1, busy = 1) => {
    const movies = [{ file: 'a', times: [20] }, { file: 'a', times: [time] }];
    const frames = [[layer(0)], ...Array.from({ length: gap }, () => []), [layer(1)]];
    for (let i = 0; i < busy; i++) {
      movies.push({ file: 'b', times: frames.map(() => 0) });
      for (const f of frames) f.push(layer(i + 2));
    }
    return decodeWindows({ movies, frames }, tracks);
  };
  const shared = cut(40);
  assert.equal(shared.ranges.length, 2);
  assert.deepEqual(shared.ranges[0].input.stamps, [20, 40]);
  assert.deepEqual(shared.ranges[0].input.packets.map(p => p.pts), [0, 60, 20, 40]);
  assert.deepEqual(shared.frames.map(f => f.map(l => l.movie)), [[0, 1], [1], [0, 1]]);
  assert.equal(cut(20).ranges.length, 2);
  assert.equal(cut(0).ranges.length, 3); // backward seek
  assert.equal(cut(80).ranges.length, 3); // a different key frame
  assert.equal(cut(40, 96).ranges.length, 3);
  assert.equal(cut(40, 1, 3).ranges.length, 5);
  const overlap = decodeWindows({ movies: [{ file: 'a', times: [20] }, { file: 'a', times: [40] }],
    frames: [[layer(1), layer(0)]] }, tracks);
  assert.deepEqual(overlap.frames[0].map(l => l.movie), [1, 0]);
});

test('cover respects object-position and contain snaps size and origin independently', () => {
  const params = [0, 0, 100, 100, .25, .5, 0, 0, 1];
  const video = { width: 200, height: 100 };
  assert.deepEqual(pictureUV({ params }, video).slice(4, 8), [.125, 0, .5, 1]);
  assert.deepEqual(pictureUV({ params, fit: 'contain' }, video).slice(4, 8), [0, 25, -100, -50]);
  assert.deepEqual(pictureUV({ params, fit: 'fill' }, video).slice(4, 8), [0, 0, 1, 1]);
  assert.deepEqual(params.slice(4, 8), [.25, .5, 0, 0]);
});

const tools = ['ffprobe', 'ffmpeg'].every(name => spawnSync(name, ['-version'], {windowsHide:true}).status === 0);

test('Windows dual delivery waits for two NVENC sessions and returns both on startup failure', { timeout: 5000 }, async t => {
  const plan = { width: 128, height: 72, movies: [], frames: [[]] };
  const video = ['-c:v', 'h264_nvenc'];
  let closed = 0, starts = 0;
  const stage = { ready: Promise.resolve({}), attach() {}, async close() { closed++; } };
  const render = signal => encodeWindows(plan, 'out.mp4', {
    stage, signal, format: { video, ceiling: { video } }, rateFile: 'rate.mp4', rate: { fps: 25, num: 25, den: 1 },
  });
  const spawn = t.mock.method(childProcess, 'spawn', () => { starts++; throw new Error('fake spawn failure'); });
  syncBuiltinESMExports();
  const held = await Promise.all(Array.from({ length: NVENC_LIMIT - 1 }, () => acquireNvencSlot('hevc_nvenc')));
  try {
    const stop = new AbortController();
    const waiting = render(stop.signal);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(starts, 0);
    stop.abort();
    await assert.rejects(waiting, /cancelled/);
    assert.equal(closed, 1);
    held.pop()();
    await assert.rejects(render(), /fake spawn failure/);
    await assert.rejects(render(), /fake spawn failure/);
    assert.equal(starts, 2);
    assert.equal(closed, 3);
  } finally {
    for (const release of held) release();
    spawn.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a long FFmpeg shutdown keeps the first NVENC failure for the queue', async t => {
  const stage = { ready: Promise.resolve({ evaluate: async () => {} }), attach() {}, async close() {} };
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { end() {} }), stderr: new EventEmitter(),
    });
    queueMicrotask(() => {
      proc.stderr.emit('data', 'OpenEncodeSessionEx failed: out of memory (10)\n');
      proc.stderr.emit('data', 'no packets were written\n'.repeat(400));
      proc.stderr.emit('data', 'shutdown');
      proc.emit('close', 1);
    });
    return proc;
  });
  syncBuiltinESMExports();
  t.after(() => { spawn.mock.restore(); syncBuiltinESMExports(); });
  const video = ['-c:v', 'h264_nvenc'];
  await assert.rejects(encodeWindows({ width: 128, height: 72, movies: [], frames: [[]] }, 'out.mp4', {
    stage, format: { video, ceiling: { video } }, rateFile: 'rate.mp4', rate: { fps: 25, num: 25, den: 1 },
  }), error => error.message.startsWith('OpenEncodeSessionEx') && error.message.endsWith('shutdown') && error.message.length <= 4096);
});

const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', ...args], { windowsHide: true });
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-gpu-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  return { file: join(root, '测试 原片.mp4'), out: join(root, 'out.mp4') };
}
function movie(file, transfer) {
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x101010:s=128x72:r=25:d=1,drawbox=x=0:y=0:w=iw:h=ih:c=white:t=fill:enable=gte(t\\,0.4)',
    '-c:v', 'libx264', '-g', '12', '-bf', '2', '-x264-params', 'scenecut=0:b-adapt=0',
    '-color_primaries', 'bt709', '-colorspace', 'bt709', '-color_trc', transfer, file]);
}
test('nominal-range xvYCC uses the BT.709 transfer only in the private decoder header', {skip: !tools}, async t => {
  const { file, out } = await fixture(t);
  movie(file, 'iec61966-2-4');
  movie(out, 'bt709');
  const before = await readFile(file);
  assert.equal((await avcSamples(file)).description, (await avcSamples(out)).description);
  assert.deepEqual(await readFile(file), before);
});

test('Windows transfer through WebCodecs, WebGPU and FFmpeg preserves trims, repeated frames and closure',
  { skip: process.platform !== 'win32' || !tools, timeout: 90_000 }, async t => {
    const { file, out } = await fixture(t);
    movie(file, 'iec61966-2-4');
    const browser = await launch({ args: ['--disable-dawn-features=use_dxc'] });
    t.after(() => browser.close());
    // Each frame crosses socket packet boundaries. Nine frames exercise
    // two batches and one trailing frame without padding or a missing drain.
    const width = 384, height = 216;
    const stage = prepareWindows(browser, width, height);
    try { await stage.ready; } catch (e) {
      if (/No hardware WebGPU adapter/.test(e.message)) return t.skip('no GPU');
      throw e;
    }
    const times = [0, 300000, 399999, 400000, 400000, 440000, 600000, 800000, 920000];
    const params = metalParams({ box: [0, 0, width, height], position: [.5, .5], scale: 1,
      opacity: 1, blend: 'normal', filter: 'none', clip: 'none', mask: 'none' });
    const plan = { width, height, movies: [{ file, times }], frames: times.map(() => [{ movie: 0, params, fit: 'contain' }]) };
    let frames = 0;
    const options = { browser, rate: { fps: 25, num: 25, den: 1 }, onFrame: () => frames++,
      format: { video: ['-c:v', 'libx264', '-crf', '12', '-threads', '1'] }, signal: new AbortController().signal };
    assert.equal(await encodeWindows(plan, out, { ...options, stage, reuse: true }), times.length);
    assert.equal(frames, times.length);
    assert.equal(browser.contexts().length, 1);
    const gray = ffmpeg(['-i', out, '-vf', 'scale=2:2', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
    assert.equal(gray.length, frames * 4);
    for (let i = 0; i < frames; i++) assert.ok(i < 3 ? gray[4*i] < 32 : gray[4*i] > 235, 'wrong picture at ' + i);
    // Index zero is local to each window. Reusing the GPU must not carry
    // the first window's opaque overlay into the next one.
    for (const color of ['white', 'black']) {
      const overlay = ffmpeg(['-f', 'lavfi', '-i', 'color=' + color + ':s=384x216', '-frames:v', '1',
        '-c:v', 'png', '-f', 'image2pipe', '-']).toString('base64');
      const ink = { width, height, movies: [], frames: [[]], overlay };
      await encodeWindows(ink, out, { ...options, stage, reuse: true });
      const pixels = ffmpeg(['-i', out, '-vf', 'scale=2:2', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
      assert.equal(pixels.length, 4);
      assert.ok(pixels.every(v => color === 'white' ? v > 235 : v < 32));
    }
    await assert.rejects(encodeWindows(plan, out, { ...options, stage, reuse: true, signal: AbortSignal.abort() }));
    assert.equal(browser.contexts().length, 0);
    assert.equal(frames, times.length + 2);
  });
