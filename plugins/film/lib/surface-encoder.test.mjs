import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { checkSurface, checkedSurfaceHash } from './surface-check.mjs';
import { PageFrameError } from './host.mjs';
import { completeBackground, encodeSurface, mount, surfaceConfig, SurfaceError, surfaceKeys, surfaceMetadata } from './surface-encoder.mjs';
import { backgroundLimit, backgroundTimes, fitsBackgroundCuts, preferSurface, surfaceCandidate, svgSurfaceCandidate, surfaceDevice } from './surface-video.mjs';
import { render } from './render.mjs';

test('surface AVC uses only compatible hardware MP4 presets and bounded frame clocks', () => {
  const preset = (encoder, quality = 'high') => mp4ChipDelivery(encoder, 10e6, { quality, gop: 60 });
  const ask = { platform: 'win32', enabled: true, encoder: 'h264_nvenc', format: preset('h264_nvenc'),
    rate: { num: 30000, den: 1001 }, size: { w: 1920, h: 1080 } };
  for (const encoder of ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox']) {
    const config = surfaceConfig({ ...ask, encoder, format: preset(encoder),
      ...(encoder.endsWith('videotoolbox') ? { platform: 'darwin', arch: 'arm64' } : {}) });
    assert.equal(config.bitrate, 10e6);
    assert.equal(config.framerate, 30000 / 1001);
    assert.equal(config.hardwareAcceleration, 'prefer-hardware');
  }
  for (const opts of [{ enabled: false }, { platform: 'linux' }, { platform: 'darwin', arch: 'x64' },
    { encoder: 'hevc_nvenc' }, { encoder: 'libx264' }, { format: preset(ask.encoder, 'master') },
    { format: { ...ask.format, video: [...ask.format.video, '-force_key_frames', '0,1'] } },
    { format: { ...ask.format, copy: true } }, { format: { ...ask.format, ceiling: undefined } },
    { rate: { num: 0, den: 1 } }, { rate: { num: 100, den: 1 } }, { size: { w: 1919, h: 1080 } },
    { size: { w: 8192, h: 4320 } }]) assert.equal(surfaceConfig({ ...ask, ...opts }), null);
  assert.deepEqual(surfaceKeys(1, 24), [0]);
  assert.deepEqual(surfaceKeys(120, 30000 / 1001), [0, 60, 119]);
});

test('background planning reserves references by raster and binary searches even the clamped last tick', () => {
  const hd = { width: 1920, height: 1080 }, uhd = { width: 3840, height: 2160 };
  assert.equal(backgroundLimit(hd, 8 * 2 ** 30), 16);
  assert.equal(backgroundLimit(uhd, 8 * 2 ** 30), 5);
  assert.equal(backgroundLimit(uhd, 2 ** 30), 4);
  for (const fps of [24, 30000/1001, 60]) {
    const end = 100 / fps, a = 39, b = 101;
    const clip = { span: { from: 0, to: 5, speed: 1 }, row: { src: 'a.mp4' } };
    for (const [at, stop] of [[0, 1], [49/fps, 87/fps], [0, end], [end-.001, end], [end, end+1]]) {
      const frames = [];
      for (let i = a; i < b; i++) {
        const t = Math.min(i/fps, end-1e-4);
        if (t >= at && t < stop) frames.push(i-a);
      }
      const result = backgroundTimes({ ...clip, at, end:stop }, a, b, fps, end);
      assert.equal(result.first, frames[0]);
      assert.equal(result.times.length, frames.length);
    }
  }
});

test('sequential video uses the timeline cut boundaries and waits for the precise NTSC clock', async () => {
  const clip = { row: { src: 'film.mp4' }, span: { from: 0, to: 1, speed: 1 }, precise: true,
    at: 1, end: 2 };
  const { first, times } = backgroundTimes(clip, 24, 66, 30, 3);
  assert.equal(first, 6);
  assert.equal(times.length, 30);
  assert.ok(times[1] < 33367 && times[1] > 33333);
  assert.equal(backgroundTimes({ ...clip, span: { from: 0, to: .4, speed: .5, lastSeek: .399 } }, 24, 66, 30, 3)
    .times.at(-1), 399001);
  let requests = 0;
  assert.equal(surfaceCandidate(119, 30000 / 1001, 1), false);
  assert.equal(surfaceCandidate(120, 30000 / 1001, 32), true);
  assert.equal(surfaceCandidate(120, 30, 33), false);
  const options = { film: { page: { evaluate: () => { requests++; return []; } } }, root: '.', entry: 'film.html',
    a: 0, b: 30, fps: 30, plain: new Set(['camera.mov']) };
  assert.equal(await preferSurface(options), false);
  assert.equal(requests, 0);
  assert.equal(await preferSurface({ ...options, b: 300 }), false);
  assert.equal(requests, 1);
});

test('unpaced SVG video requires a compatible clock and enough pictures in the final part', () => {
  assert.equal(svgSurfaceCandidate(4, 30, false), false);
  assert.equal(svgSurfaceCandidate(3, 30, 'auto'), false);
  assert.equal(svgSurfaceCandidate(3, 30, true), true);
  assert.equal(svgSurfaceCandidate(4, 30000 / 1001, 'auto'), true);
  assert.equal(svgSurfaceCandidate(4.1, 30, 'auto', 3), false);
  assert.equal(svgSurfaceCandidate(4.1, 30, 'auto', 1), true);
  assert.equal(svgSurfaceCandidate(4 + 8 / 30, 30, 'auto', 3), true);
});

test('packet cuts use the sampled clock on both sides of each worker boundary', () => {
  const chunks = [{ a: 0, b: 60 }, { a: 60, b: 120 }];
  const fit = (cuts, limit = 4) => fitsBackgroundCuts(cuts, chunks, 30, 4, limit);
  assert.ok(fit([1, 2, 3], 2));
  assert.ok(!fit([1, 2, 3], 1));
  assert.ok(!fit([1, 1.9, 3])); // three frames left before the seam
  assert.ok(!fit([1, 2.1, 3])); // three frames left after the seam
  assert.ok(fit([7.01 / 30, 2, 112 / 30]));
  assert.ok(!fit([7 / 30, 2, 112 / 30]));
  assert.ok(!fit([8 / 30, 2, 112.01 / 30]));
  assert.ok(fitsBackgroundCuts([1, 2, 3], chunks, 30000 / 1001, 4, 2));
});

test('packet backgrounds require a complete partition with one stamp per frame and distinct clips', () => {
  const span = (id, first, last) => ({ id, first, last, input: { stamps: Array(last - first).fill(0) } });
  const first = span('a', 0, 10), last = span('c', 20, 30);
  assert.ok(completeBackground([first, span('b', 10, 20), last], 30));
  for (const middle of [span('b', 9, 19), span('b', 11, 21), span('a', 10, 20),
    { ...span('b', 10, 20), input: { stamps: [] } }]) {
    assert.ok(!completeBackground([first, middle, last], 30));
  }
  assert.ok(!completeBackground([first, last], 30));
  assert.ok(!completeBackground([first, span('b', 10, 17)], 17));
  assert.ok(!completeBackground([first], 11));
});

test('an unpaced surface refuses missing packet video before seeking the DOM', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(encodeSurface({ signal, requireBackground: true, a: 30, b: 60,
    seek() { assert.fail('DOM presentation needs a paced browser'); } }),
  error => error instanceof SurfaceError && error.message === 'incomplete video background');
});

test('an unavailable default browser encoder can use a separate NVIDIA D3D12 worker only while needed', async () => {
  const config = { codec:'avc1.64002a', width:1920, height:1080, hardwareAcceleration:'prefer-hardware' };
  const requested = [];
  let supported = false;
  const VideoEncoder = { isConfigSupported: async c => { requested.push(c); return { supported }; } };
  const page = { evaluate: (fn, arg) => runInNewContext('(' + fn + ')(arg)', { arg, VideoEncoder }) };
  const decide = (encoder, renderer, platform = 'win32') => surfaceDevice(page, config, encoder, renderer, platform);
  assert.equal(await decide('h264_nvenc', 'ANGLE (NVIDIA)'), 'd3d12');
  assert.equal(await decide('h264_nvenc', 'AMD'), null);
  assert.equal(await decide('h264_amf', 'AMD'), null);
  assert.equal(await decide('h264_videotoolbox', 'Apple', 'darwin'), null);
  supported = true;
  assert.equal(await decide('h264_nvenc', 'ANGLE (NVIDIA)'), 'default');
  assert.deepEqual(requested, Array(5).fill(config));
});

class BrowserBytes extends Uint8Array {
  toBase64() { return Buffer.from(this).toString('base64'); }
}

function makeSurfaceMountEnv({ onDraw, VideoEncoder, windowExtras = {}, count = 1, keys = [0], d3d12 = false }) {
  const style = () => ({ perspective: 'none', transform: 'none', backgroundImage: 'none', opacity: '1', filter: 'none', backgroundColor: '#000' });
  const node = localName => ({ localName, dataset: {}, style: { cssText: '', setProperty() {}, getPropertyValue: () => '' },
    children: [], firstChild: null, parentElement: null, parentNode: null, isConnected: true, setAttribute() {},
    remove() {
      if (!this.parentNode) return;
      const list = this.parentNode.children, i = list.indexOf(this);
      if (i >= 0) list.splice(i, 1);
      this.parentNode.firstChild = list[0] ?? null;
      this.parentElement = this.parentNode = null;
    },
    append(...els) {
      for (const el of els) {
        el.remove();
        el.parentElement = el.parentNode = this;
        this.children.push(el);
      }
      this.firstChild = this.children[0] ?? null;
    },
    moveBefore(el) { this.append(el); } });
  const body = Object.assign(node('body'), { clientWidth: 640, clientHeight: 360 });
  body.append(node('section'));
  const canvas = Object.assign(node('canvas'), {
    width: 0, height: 0,
    getContext: () => ({ fillStyle: '', fillRect() {}, drawElementImage() { onDraw?.(); } }),
    addEventListener(type, fn) { if (type === 'paint') this._onPaint = fn; },
    requestPaint() { this._onPaint?.(); },
  });
  class FakeVideoFrame { constructor(_src, init) { this.timestamp = init?.timestamp ?? 0; } close() {} }
  const window = { __filmEditor: { stage: { clips: () => [] } }, ...windowExtras };
  return {
    window, top: window, globalThis: window, devicePixelRatio: 1,
    document: { body, createElement: tag => (tag === 'canvas' ? canvas : node(tag)) },
    getComputedStyle: style,
    HTMLCanvasElement: { prototype: { requestPaint() {} } },
    CanvasRenderingContext2D: { prototype: { drawElementImage() {} } },
    Uint8Array: BrowserBytes, VideoFrame: FakeVideoFrame, VideoEncoder,
    setTimeout, clearTimeout, Error,
    arg: { config: { width: 640, height: 360 }, count, keys, num: 30, den: 1, windows: [], d3d12 },
  };
}

test('browser surface output validates limited-range Rec.709 metadata on default and D3D12 encoders', async () => {
  const valid = { fullRange: false, matrix: 'bt709', primaries: 'bt709', transfer: 'iec61966-2-1' };
  const config = colorSpace => ({ decoderConfig: { colorSpace } });
  async function runMount(packets, d3d12 = false) {
    class FakeVideoEncoder {
      static async isConfigSupported(c) { return { supported: true, config: c }; }
      constructor(cb) { this.cb = cb; this.state = 'unconfigured'; this.encodeQueueSize = 0; this.index = 0; }
      configure() { this.state = 'configured'; }
      encode(frame) {
        const entry = packets[this.index++];
        const bytes = new Uint8Array([1, 2, 3, this.index]);
        this.cb.output({ timestamp: frame.timestamp, type: 'key', byteLength: bytes.length, copyTo: dst => dst.set(bytes) }, entry);
      }
      async flush() {}
      close() { this.state = 'closed'; }
    }
    const stage = await runInNewContext('(' + mount.toString() + ')(arg)',
      makeSurfaceMountEnv({ VideoEncoder: FakeVideoEncoder, count: packets.length, keys: [0, 1], d3d12 }));
    try {
      const chunks = [];
      for (let i = 0; i <= packets.length; i++) chunks.push(Buffer.from(await stage.take(i), 'base64'));
      return Buffer.concat(chunks);
    } finally { stage.close(); }
  }

  for (const d3d12 of [false, true]) {
    const updated = config({ ...valid, transfer: 'bt709' });
    assert.deepEqual(await runMount([config(valid), {}, updated], d3d12),
      Buffer.from([1, 2, 3, 1, 1, 2, 3, 2, 1, 2, 3, 3]));
    assert.deepEqual(await runMount([updated], d3d12), Buffer.from([1, 2, 3, 1]));
    for (const bad of [
      undefined, {}, { decoderConfig: {} },
      config({ ...valid, fullRange: undefined }),
      config({ ...valid, fullRange: null }),
      config({ ...valid, fullRange: true }),
      config({ ...valid, matrix: 'smpte170m' }),
      config({ ...valid, primaries: 'smpte170m' }),
      config({ ...valid, transfer: 'smpte170m' }),
      config({ ...valid, transfer: 'smpte2084' }),
    ]) {
      await assert.rejects(() => runMount([bad], d3d12), /unexpected surface colour/);
      if (bad?.decoderConfig) {
        await assert.rejects(() => runMount([config(valid), bad], d3d12), /unexpected surface colour/);
      }
    }
  }
});

test('surface take rejects lost visible WebGL state before drawing or encoding, and encodeSurface preserves PageFrameError (#1002)', async () => {
  let drawn = 0, encoded = 0;
  class FakeVideoEncoder {
    static async isConfigSupported(c) { return { supported: true, config: c }; }
    constructor() { this.state = 'unconfigured'; this.encodeQueueSize = 0; }
    configure() { this.state = 'configured'; }
    encode() { encoded++; }
    async flush() {}
    close() { this.state = 'closed'; }
  }
  const stage = await runInNewContext('(' + mount.toString() + ')(arg)', makeSurfaceMountEnv({
    onDraw: () => { drawn++; },
    VideoEncoder: FakeVideoEncoder,
    windowExtras: { __filmGL: { visibleLost: async () => [{ clip: 's0', source: 's0.html', local: 0, count: 1, stillLost: 1 }] } },
  }));
  try {
    await assert.rejects(() => stage.take(0), /Invalid surface WebGL state/);
    assert.equal(drawn, 0);
    assert.equal(encoded, 0);
  } finally {
    stage.close();
  }

  await assert.rejects(() => encodeSurface({
    film: { page: { isClosed: () => false } },
    file: join(tmpdir(), 'unused-surface-1002.mp4'),
    a: 0, b: 1, rate: { num: 30, den: 1 }, config: { width: 640, height: 360 },
    format: { video: ['-c:v', 'h264_nvenc'] }, signal: new AbortController().signal,
    seek: async () => { throw new PageFrameError('clip "s0" lost a visible WebGL context'); },
    referenceAt: async () => Buffer.alloc(0),
    progress() {},
  }), err => err instanceof PageFrameError && !(err instanceof SurfaceError));
});

test('the surface remux sets the exact AVC tick rate and preserves the encoder timing flags', () => {
  // The MP4 clock can be correct even when the SPS still signals 29 fps.
  for (const [num, den, tick] of [[30, 1, '60'], [30000, 1001, '60000/1001']]) {
    const filter = surfaceMetadata({ num, den });
    assert.match(filter, /^h264_metadata=/);
    const fields = filter.slice('h264_metadata='.length).split(':');
    assert.ok(fields.includes('tick_rate=' + tick), filter);
    assert.doesNotMatch(filter, /fixed_frame_rate_flag/);
  }
});

const tools = ['ffmpeg', 'ffprobe'].every(tool => spawnSync(tool, ['-version'], { windowsHide: true }).status === 0);
const media = ['win32', 'darwin'].includes(process.platform) && tools;
const h264Tools = tools && /\blibx264\b/.test(
  spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { windowsHide: true, encoding: 'utf8' }).stdout);

test('surface AVC retimes an untagged stream without HRD and rejects relabelled full-range black', {
  skip: !h264Tools, timeout: 30000,
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-surface-mf-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const runFfmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { input, windowsHide: true });
  const rate = { num: 30000, den: 1001 };
  const ref = runFfmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=128x72', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);
  // Model the timing and missing colour fields seen on a Windows NVIDIA encoder.
  // With no HRD, forcing fixed_frame_rate_flag from 0 to 1 can break the remux.
  const mfStream = runFfmpeg(['-f', 'lavfi', '-i', 'color=black:s=128x72:r=30000/1001', '-frames:v', '4',
    '-c:v', 'libx264', '-profile:v', 'high', '-threads:v', '1', '-bf', '0', '-g', '2', '-sc_threshold', '0',
    '-bsf:v', 'h264_metadata=tick_rate=58000/1000:fixed_frame_rate_flag=0', '-f', 'h264', 'pipe:1']);

  const validOut = join(dir, 'valid.mp4');
  runFfmpeg(['-f', 'h264', '-r', '30000/1001', '-i', 'pipe:0', '-an', '-c:v', 'copy',
    '-bsf:v', surfaceMetadata(rate), '-video_track_timescale', '30000', validOut], mfStream);
  const hash = await checkSurface(validOut, { size: { w: 128, h: 72 }, rate, count: 4, reference: new Map([[0, ref], [2, ref]]) });
  assert.equal(await checkedSurfaceHash(validOut, { size: { w: 128, h: 72 }, rate, count: 4 }), hash);

  const fullRange = runFfmpeg(['-f', 'lavfi', '-i', 'color=black:s=128x72:r=30000/1001', '-frames:v', '4',
    '-c:v', 'libx264', '-profile:v', 'high', '-threads:v', '1', '-bf', '0', '-g', '2', '-sc_threshold', '0',
    '-vf', 'scale=in_range=tv:out_range=pc,format=yuv420p', '-color_range', 'pc',
    '-f', 'h264', 'pipe:1']);
  const conflictOut = join(dir, 'conflict.mp4');
  runFfmpeg(['-f', 'h264', '-r', '30000/1001', '-i', 'pipe:0', '-an', '-c:v', 'copy',
    '-bsf:v', surfaceMetadata(rate), '-video_track_timescale', '30000', conflictOut], fullRange);
  await assert.rejects(
    checkSurface(conflictOut, { size: { w: 128, h: 72 }, rate, count: 4, reference: new Map([[0, ref], [2, ref]]) }),
    /Surface image mismatch at frame 0/,
  );
});

test('surface checks every original AVC colour declaration before the remux can overwrite it', {
  skip: !h264Tools, timeout: 30000,
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-surface-colour-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const render = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i',
    'color=c=0x808080:s=128x72:r=30', ...args, 'pipe:1'], { windowsHide: true });
  const grey = render('-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe');
  const avc = (...args) => render('-frames:v', '5', '-c:v', 'libx264', '-profile:v', 'high',
    '-threads:v', '1', '-bf', '0', '-g', '2', '-sc_threshold', '0', ...args, '-f', 'h264');
  // Substitute only the browser's output. The writer, packet checks and reference comparisons are real.
  let n = 0;
  const deliver = (...batches) => {
    const stage = { take: i => batches[i]?.toString('base64') ?? '', close() {} };
    const page = { evaluateHandle: async () => ({ evaluate: async (fn, i) => fn(stage, i), dispose: async () => {} }) };
    return encodeSurface({ film: { page }, file: join(dir, ++n + '.mp4'), a: 0, b: 5, rate: { num: 30, den: 1 },
      config: { width: 128, height: 72 }, format: { video: ['-c:v', 'h264_qsv'] }, signal: new AbortController().signal,
      seek: async () => {}, referenceAt: async () => grey, progress() {} });
  };
  const missing = avc();
  const partial = avc('-bsf:v', 'h264_metadata=transfer_characteristics=13:matrix_coefficients=1');
  const srgb = avc('-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1');
  for (const data of [missing, partial, srgb]) assert.equal((await deliver(data)).checks, 3);
  // The sampled frames (0, 2, 4) are neutral grey. A wrong range passes those comparisons but crushes
  // the shadows in between. Reject the conflict even with the browser's limited-range declaration.
  const full = avc('-vf', "drawbox=c=0x202020:t=fill:enable='eq(mod(n,2),1)',scale=in_range=tv:out_range=pc,format=yuv420p",
    '-color_range', 'pc');
  const conflict = error => error instanceof SurfaceError && /Unexpected surface AVC colour/.test(error.message);
  await assert.rejects(deliver(full), conflict);
  for (const field of ['colour_primaries', 'matrix_coefficients', 'transfer_characteristics']) {
    const changed = avc('-bsf:v', 'h264_metadata=' + field + '=6');
    await assert.rejects(deliver(Buffer.concat([missing, changed])), conflict);
    await assert.rejects(deliver(missing, changed), conflict);
  }
});

test('each painted page carries its own frame number through AVC seams and an unsupported surface retries cleanly', {
  skip: !media, timeout: 90000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-surface-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const timeline = '<meta name="viewport" content="width=640,height=360"><section><iframe src="card.html#t=0,2.002"></iframe></section>';
  writeFileSync(join(root, 'film.html'), timeline);
  // Each of the six stripes encodes one bit. A single late paint, duplicate or
  // dropped frame changes the expected number, including at the second IDR.
  const source = (extra = '') => writeFileSync(join(root, 'card.html'), `<!doctype html>
    <style>body{margin:0;display:flex}div{flex:1;height:360px}</style><body>
    <script>${extra}
      const stripes = Array.from({length:6}, () => document.body.appendChild(document.createElement('div')));
      window.film = { width:640,height:360,duration:2.002,frame(t){
        const frame = Math.round(t*30000/1001);
        stripes.forEach((el,i) => el.style.background = frame & (1<<i) ? '#eee' : '#111');
      }};
    </script>`);
  const movie = name => render([root], { out: join(root, name + '.mp4'), fps: 29.97, workers: 2, timeline,
    silent: true, gpuFrames: true, onProgress() {} });
  const check = file => {
    const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'scale=6:1:flags=area,format=gray',
      '-f', 'rawvideo', '-'], { windowsHide: true });
    assert.equal(bytes.length, 60 * 6);
    for (let i = 0; i < bytes.length; i++) assert.equal(bytes[i] >= 128, !!(Math.floor(i / 6) & (1 << (i % 6))), 'sample ' + i);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=avg_frame_rate:packet=pts,duration',
      '-of', 'json', file], { encoding: 'utf8', windowsHide: true }));
    assert.equal(probe.streams[0].avg_frame_rate, '30000/1001');
    assert.equal(probe.packets.length, 60);
    assert.deepEqual(probe.packets.map(p => p.pts).sort((a,b) => a-b),
      Array.from({ length: 60 }, (_,i) => i * probe.packets[0].duration));
  };
  source();
  const first = await movie('numbered');
  check(first.out);
  if (first.encoder !== 'h264_webcodecs') {
    if (process.env.OPENFILM_REQUIRE_SURFACE === '1') assert.fail('expected real hardware surface encoding');
    return t.skip('No validated hardware encoder for this Chromium and adapter');
  }
  assert.equal(first.drawing.surfaceFrames, 60);
  assert.equal(first.drawing.surfaceChecks, 6);
  assert.equal(first.drawing.captures, 6);
  const stop = new AbortController();
  const attempts = [];
  const cancelled = join(root, 'cancelled.mp4');
  await assert.rejects(render([root], { out: cancelled, fps: 29.97, workers: 1, timeline, silent: true,
    gpuFrames: true, signal: stop.signal, onEncoder(name) { attempts.push(name); },
    onProgress(frame) { if (frame === 5) stop.abort(); } }));
  assert.equal(stop.signal.aborted, true);
  assert.deepEqual(attempts, ['h264_webcodecs']);
  assert.equal(existsSync(cancelled), false);

  source('parent.HTMLCanvasElement.prototype.requestPaint = undefined;');
  const retry = await movie('ordinary');
  assert.equal(retry.drawing.surfaceFallbacks, 1);
  assert.notEqual(retry.encoder, 'h264_webcodecs');
  check(retry.out);
});

test('an export of its own accord does not try on a Mac what the encoder there never passes', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64' || !media, timeout: 90000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-surface-mac-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const timeline = '<meta name="viewport" content="width=640,height=360"><section><iframe src="card.html#t=0,1.5"></iframe></section>';
  writeFileSync(join(root, 'film.html'), timeline);
  writeFileSync(join(root, 'card.html'), '<!doctype html><body><script>window.film = { width:640,height:360,duration:1.5,frame(t){ document.body.style.background = `rgb(${Math.round(t*100)},0,0)`; } };</script>');
  const tried = async (options = {}) => {
    const reasons = [];
    const { encoder } = await render([root], { out: join(root, 'film.mp4'), fps: 30, workers: 1, timeline, silent: true, onProgress() {},
      onChunkRoute(e) { if (e?.state === 'started') reasons.push(e.reason); }, ...options });
    return { encoder, surface: reasons.includes('webcodecs') };
  };
  const own = await tried();
  if (own.encoder !== 'h264_videotoolbox') return t.skip('no hardware encoder here');
  assert.equal(own.surface, false);
  assert.equal((await tried({ gpuFrames: true })).surface, true);
});

test('automatic surface decoding retains every B-frame, repeats and cuts and recovers a refused background locally', {
  skip: !media, timeout: 90000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-auto-video-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Each luma stripe is a bit of the source PTS. The second cut repeats
  // pictures from an earlier GOP at an offset, below a moving HTML title.
  const w = 640, h = 360, frame = w * h * 3 / 2;
  const input = Buffer.alloc(frame * 90, 128);
  for (let n = 0; n < 90; n++) {
    for (let y = 0; y < h; y++) for (let k = 0; k < 8; k++) {
      const p = frame * n + y * w + k * 80;
      input.fill(n & (1 << k) ? 225 : 28, p, p + 80);
    }
  }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-video_size', '640x360',
    '-framerate', '30', '-i', '-', '-c:v', 'libx264', '-bf', '2', '-g', '30', '-x264-params', 'b-adapt=0:scenecut=0',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(root, 'bits.mp4')],
  { input, windowsHide: true });
  const edit = '<meta name="viewport" content="width=640,height=360"><section><iframe src="top.html#t=0,4"></iframe></section>'
    + '<section><video src="bits.mp4#t=0,2"></video><video at="2" src="bits.mp4#t=0.5,2.5"></video></section>';
  const invert = Array.from({ length: 8 }, (_, i) => [1, 2, 4].map(bit => +!(i & bit)).join(' '));
  writeFileSync(join(root, 'invert.cube'), ['LUT_3D_SIZE 2', ...invert, ''].join('\n'));
  const cuts = edit.slice(0, edit.lastIndexOf('<section>')) + '<section>' + Array.from({ length: 8 }, (_, i) =>
    `<video id="c${i}" data-openfilm-frame-cut="30" overrides='[{"volume":[[0,0.8],[2,1]]}]' at="${i/2}" src="bits.mp4#t=${i%4/2},${i%4/2+.5}"></video>`).join('') + '</section>';
  for (const scenario of ['auto', 'retry', 'graded', 'many', 'styled']) {
    const fault = scenario === 'retry', graded = scenario === 'graded';
    const many = scenario === 'many' || scenario === 'styled';
    const styled = scenario === 'styled';
    const timeline = styled ? '<style>#c2 {opacity:.97}</style>' + cuts : many ? cuts : graded ? edit.replaceAll('<video ', '<video style="--of-lut:url(invert.cube)" ') : edit;
    writeFileSync(join(root, 'film.html'), timeline);
    writeFileSync(join(root, 'top.html'), '<!doctype html><body><div style="position:absolute;width:10px;height:8px;background:#888"></div>'
      + '<script>' + (fault ? 'parent.VideoDecoder=undefined;' : '')
      + 'window.film={width:640,height:360,duration:4,frame(t){document.querySelector("div").style.left=(t*90)+"px"}}</script>');
    const out = join(root, scenario + '.mp4');
    const result = await render([root], { out, timeline, fps: 30, workers: 1, silent: true, onProgress() {} });
    if (scenario === 'auto' && result.encoder !== 'h264_webcodecs' && process.env.OPENFILM_REQUIRE_SURFACE !== '1')
      return t.skip('No validated hardware surface encoder');
    assert.equal(result.encoder, 'h264_webcodecs');
    assert.equal(result.drawing.surfaceVideoFrames, fault ? 0 : styled ? 105 : 120);
    assert.equal(result.drawing.surfaceVideoFallbacks, fault || styled ? 1 : 0);
    assert.equal(result.drawing.surfaceGradedFrames, graded ? 120 : 0);
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'crop=640:100:0:120,scale=8:1:flags=area,format=gray',
      '-f', 'rawvideo', '-'], { windowsHide: true });
    assert.equal(pixels.length, 120 * 8);
    for (let i = 0; i < pixels.length; i++) {
      const n = Math.floor(i / 8);
      assert.equal(pixels[i] > 127, graded !== !!((many ? n % 60 : n < 60 ? n : n - 45) & (1 << (i % 8))), scenario + ' frame ' + n);
    }
  }
});

test('detailed 1080p footage retains the first keyframe, color checks and cuts after hardware startup', {
  skip: process.platform !== 'win32' || process.env.OPENFILM_REQUIRE_SURFACE !== '1', timeout: 90_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-surface-detail-'));
  t.after(() => rmSync(root, { recursive:true, force:true, maxRetries:5 }));
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=1920x1080:rate=24:duration=2',
    '-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-g','48','-colorspace','bt709',
    '-color_primaries','bt709','-color_trc','bt709','-color_range','tv',join(root,'detail.mp4')], { windowsHide:true });
  const timeline = '<meta name="viewport" content="width=1920,height=1080"><section><iframe src="top.html#t=0,4"></iframe></section>'
    + '<section><video src="detail.mp4#t=0,2"></video><video at="2" src="detail.mp4#t=0,2"></video></section>';
  writeFileSync(join(root, 'film.html'), timeline);
  writeFileSync(join(root, 'top.html'), '<!doctype html><body><div style="position:absolute;width:180px;height:40px;background:#888">OpenFilm</div>'
    + '<script>window.film={width:1920,height:1080,duration:4,frame(t){document.querySelector("div").style.left=(t*172)+"px"}}</script>');
  const out = join(root, 'out.mp4');
  const { observeMediaCopies } = await import('openfilm/kernel/seekable');
  const copies = [];
  const result = await observeMediaCopies(event => copies.push(event.kind), () =>
    render([root], { out, timeline, fps:24, workers:1, silent:true, onProgress() {} }));
  assert.equal(result.encoder, 'h264_webcodecs');
  assert.ok(!copies.includes('seekable'), 'sequential AVC should not transcode the source for random seeking');
  assert.equal(result.drawing.surfaceVideoFrames, 96);
  assert.equal(result.drawing.surfaceChecks, 3);
  const times = JSON.parse(execFileSync('ffprobe', ['-v','error','-select_streams','v:0','-show_entries',
    'frame=pts_time','-of','json',out], { windowsHide:true, encoding:'utf8' })).frames;
  assert.deepEqual(times.map(f => +f.pts_time), Array.from({ length:96 }, (_, i) => +(i / 24).toFixed(6)));
});
