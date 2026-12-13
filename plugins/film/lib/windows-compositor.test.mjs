import { test } from 'node:test';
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
import { samplesFor, pictureUV, decodeWindows } from './windows-pictures.mjs';
import { avcSamples } from './avc-samples.mjs';
import { encodeWindows, prepareWindows } from './windows-compositor.mjs';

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
    assert.equal(await encodeWindows(plan, out, { ...options, stage }), times.length);
    assert.equal(frames, times.length);
    assert.equal(browser.contexts().length, 0);
    const gray = ffmpeg(['-i', out, '-vf', 'scale=2:2', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
    assert.equal(gray.length, frames * 4);
    for (let i = 0; i < frames; i++) assert.ok(i < 3 ? gray[4*i] < 32 : gray[4*i] > 235, 'wrong picture at ' + i);
    await assert.rejects(encodeWindows(plan, out, { ...options, signal: AbortSignal.abort() }));
    assert.equal(frames, times.length);
  });
