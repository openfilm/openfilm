import assert from 'node:assert/strict';
import child from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { FRAMES_709, mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { metalExecutable } from 'openfilm/kernel/macos-metal';
import { encodeMetal } from './metal.mjs';
import { metalDeliverySettings, sameMetalChart, tryMetalDelivery, validMetalMovie } from './metal-delivery.mjs';
import { exactRate } from './rate.mjs';

const mac = { platform: 'darwin', arch: 'arm64' };
const plan = { width: 320, height: 180, movies: [], frames: [[], [], []] };
const pix = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,' + FRAMES_709;
const format = { ...mp4ChipDelivery('h264_videotoolbox', 2e6, { quality: 'high', gop: 60 }), pix };
const options = { rate: exactRate(29.97), format, singlePart: true, onFrame() {} };
const settings = metalDeliverySettings(plan, options, mac);
const metadata = {
  streams: [{ codec_name: 'h264', codec_tag_string: 'avc1', profile: 'High', pix_fmt: 'yuv420p',
    extradata_hash: 'SHA256:' + 'a'.repeat(64), has_b_frames: 1,
    width: 320, height: 180, color_range: 'tv', color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709',
    sample_aspect_ratio: '1:1', start_pts: 0, nb_frames: '3', avg_frame_rate: '30000/1001', time_base: '1/30000', duration_ts: 3003 }],
  packets: [0, 2, 1].map((frame, i) => ({ pts: frame * 1001, dts: (i - 1) * 1001, duration: 1001, flags: i ? '__' : 'K_' })),
};

test('Metal delivery automatically tests Apple Silicon VideoToolbox SDR presets without an environment switch', () => {
  const check = (p = {}, o = {}, machine = {}) => metalDeliverySettings({ ...plan, ...p }, { ...options, ...o }, { ...mac, ...machine });
  assert.deepEqual(settings, { num: 30000, den: 1001, gop: 60, quality: 72 });
  const standard = { ...mp4ChipDelivery('h264_videotoolbox', 8e6, { quality: 'standard', gop: 60 }),
    pix: 'scale=320:180:flags=lanczos,setsar=1,' + pix };
  assert.deepEqual(check({}, { format: standard, rate: exactRate(30) }), { num: 30, den: 1, gop: 60, quality: 64 });
  assert.deepEqual(check({}, { singlePart: false }), settings);
  for (const machine of [{ arch: 'x64' }, { platform: 'win32' }]) assert.equal(check({}, {}, machine), null);
  for (const p of [{ draftLayer: true }, { width: 319 }, { height: 4098 }, { frames: [[]] }, { frames: Array(601).fill([]) }]) assert.equal(check(p), null);
  for (const o of [{ singlePart: undefined }, { rateFile: 'rate.mp4' }, { rate: exactRate(23.5) }, { rate: exactRate(60) }]) assert.equal(check({}, o), null);
  for (const f of [{ pix: pix.replace('420p', '420p10le') }, { pix: pix.replace('bt709', 'bt601') },
    { pix: pix.replace('yuv420p', 'p010le') }, { pix: pix.replace('bt709', 'bt2020') },
    { pix: pix.replace('color_trc=bt709', 'color_trc=smpte2084') },
    { video: [...format.video, '-force_key_frames', '1'] }, { video: format.video.map(v => v === '72' ? '82' : v) },
    { video: ['-c:v', 'libx264'] }, { ceiling: undefined }, { ceiling: { ...format.ceiling, video: ['-c:v', 'hevc_videotoolbox'] } }]) {
    assert.equal(check({}, { format: { ...format, ...f } }), null);
  }
});

test('page cuts begin the picture anew without giving the native encoder up', () => {
  const frames = Array.from({ length: 90 }, () => []);
  const asked = (times, bounded = times) => metalDeliverySettings({ ...plan, frames }, { ...options, rate: exactRate(30), format: { ...format,
    video: [...format.video, '-force_key_frames', times], ceiling: { ...format.ceiling, video: [...format.ceiling.video, '-force_key_frames', bounded] } } }, mac);
  const usual = { num: 30, den: 1, gop: 60, quality: 72 };
  assert.deepEqual(asked('0.5,2.966667'), { ...usual, keys: [15, 89] });
  /* only what every encoder asked would be told alike, and frames there are */
  for (const times of [['0.5', '0.6'], ['0'], ['2,1'], ['1,1'], ['3'], ['-1'], ['source']]) assert.equal(asked(...times), null, String(times));
  const packets = metadata.packets.map((p) => ({ ...p }));
  assert.equal(validMetalMovie({ ...metadata, packets }, plan, { ...settings, keys: [2] }), false, 'a cut that is no key frame');
  packets.find((p) => p.pts === 2 * 1001).flags = 'K_';
  assert.equal(validMetalMovie({ ...metadata, packets }, plan, { ...settings, keys: [2] }), true);
  assert.equal(validMetalMovie({ ...metadata, packets }, plan, { ...settings, keys: [1, 2] }), false);
});

function chart() {
  const y = 160 * 90;
  return Buffer.concat([true, true, false, false, true, true].map(visible => {
    const frame = Buffer.alloc(y * 1.5, 128);
    frame.fill(16, 0, y);
    if (visible) frame.fill(204, 0, y / 2).fill(20, y, y * 1.125).fill(240, y * 1.25, y * 1.375);
    return frame;
  }));
}

test('the automatic hardware check rejects blank, mistimed or colour-shifted charts, including chroma-only errors', () => {
  const y = 160 * 90, a = chart();
  assert.equal(sameMetalChart(a, a), true);
  assert.equal(sameMetalChart(a, a.map(v => v + 1)), true);
  assert.equal(sameMetalChart(a, a.subarray(1)), false);
  const blank = Buffer.alloc(a.length, 16);
  assert.equal(sameMetalChart(blank, blank), false);
  assert.equal(sameMetalChart(a, Buffer.from(a).copyWithin(0, y * 3, y * 4.5)), false);
  assert.equal(sameMetalChart(a, Buffer.from(a).fill(128, y, y * 1.5)), false);
  assert.equal(sameMetalChart(a, a.map((v, i) => i < y ? v : v + 3)), false);
});

test('native MP4 acceptance checks the original rational clock, every packet, keyframes and BT.709', () => {
  assert.equal(validMetalMovie(metadata, plan, settings), true);
  assert.equal(validMetalMovie(metadata, plan, { ...settings, gop: 2 }), false);
  for (const s of [{ color_transfer: 'smpte2084' }, { color_range: 'pc' }, { color_primaries: 'unknown' }, { color_space: 'bt470bg' },
    { width: 318 }, { height: 182 }, { sample_aspect_ratio: '4:3' }, { codec_name: 'hevc' }, { profile: 'Main' },
    { start_pts: 1 }, { duration_ts: 3000 }, { time_base: '1/1000' }, { avg_frame_rate: '30/1' }, { nb_frames: '2' }]) {
    assert.equal(validMetalMovie({ ...metadata, streams: [{ ...metadata.streams[0], ...s }] }, plan, settings), false, JSON.stringify(s));
  }
  for (const [i, p] of [[0, { flags: '__' }], [1, { flags: '_C' }], [1, { duration: 1000 }], [2, { dts: 1000 }], [2, { pts: 2002 }]]) {
    const broken = structuredClone(metadata);
    Object.assign(broken.packets[i], p);
    assert.equal(validMetalMovie(broken, plan, settings), false);
  }
  assert.equal(validMetalMovie({ ...metadata, packets: metadata.packets.slice(0, -1) }, plan, settings), false);
});

test('the encoder reaps a failed helper and retries the original pipe exactly once, with monotonic progress', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-vt-staging-'));
  const file = join(dir, 'out.mp4');
  const restore = [];
  for (const [key, value] of [['platform', 'darwin'], ['arch', 'arm64']]) {
    const original = Object.getOwnPropertyDescriptor(process, key);
    Object.defineProperty(process, key, { value });
    restore.push(() => Object.defineProperty(process, key, original));
  }
  for (const [key, value] of [['OPENFILM_INSTALL_DIR', dir]]) {
    const old = process.env[key];
    process.env[key] = value;
    restore.push(() => { if (old == null) delete process.env[key]; else process.env[key] = old; });
  }
  t.after(() => {
    for (const undo of restore) undo();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  });
  let mode, cancel, live, retries, progress, calls;
  let calibrations = 0, openCounts = 0;
  t.mock.method(child, 'spawn', (cmd, args, opts) => {
    const process = new EventEmitter();
    const native = args[0] === '--metal-vt-3';
    let timer;
    const close = code => {
      clearTimeout(timer);
      if (native) live = false;
      process.exitCode = code;
      process.emit('close', code);
    };
    Object.assign(process, { stdin: new PassThrough(), stderr: new PassThrough(), stdout: new PassThrough(),
      exitCode: null, signalCode: null, kill() { close(1); } });
    if (cmd === 'ffmpeg') {
      assert.equal(live, false);
      if (args.at(-1).endsWith('raw.mp4')) {
        calibrations++;
        setImmediate(close, 0);
        return process;
      }
      assert.equal(args.at(-1), file);
      assert.equal(args.filter(a => a === '-c:v').length, 1);
      retries++;
      writeFileSync(file, 'pipe');
      setImmediate(close, 0);
    } else {
      let json = '';
      process.stdin.on('data', data => { json += data; });
      process.stdin.on('finish', () => {
        if (!native) {
          assert.equal(JSON.parse(json).delivery, undefined);
          process.stderr.write('.\n'.repeat(JSON.parse(json).frames.length));
          return close(0);
        }
        assert.deepEqual(JSON.parse(json).delivery, { ...settings, trackScale: 30000 });
        if (opts.cwd.includes('openfilm-vt-check-')) {
          assert.equal(JSON.parse(json).frames.length, 6);
          process.stderr.write('vt-frame\n'.repeat(6) + 'vt-complete\n');
          return close(0);
        }
        live = true;
        calls++;
        writeFileSync(join(opts.cwd, 'movie.mp4'), 'native');
        if (mode === 'old') return process.stderr.write('.\n');
        process.stderr.write('vt-frame\nvt-frame\n');
        if (mode === 'abort') return cancel.abort(new Error('user stopped'));
        if (mode === 'stall') { timer = setTimeout(close, 1000, 1); return; }
        if (mode === 'crash') return close(1);
        if (mode !== 'short') process.stderr.write('vt-frame\nvt-complete\n');
        close(0);
      });
    }
    return process;
  });
  t.mock.method(child, 'execFile', (cmd, args, opts, reply) => {
    if (cmd === 'ffmpeg') {
      const failed = mode === 'wrong colour' && args[args.indexOf('-i') + 1].endsWith('movie.mp4');
      return setImmediate(reply, null, failed ? chart().fill(128) : chart(), '');
    }
    assert.equal(cmd, 'ffprobe');
    const sample = args.at(-1).includes('openfilm-vt-check-');
    const info = structuredClone(metadata);
    if (sample) {
      Object.assign(info.streams[0], { duration_ts: 6006, nb_frames: '6' });
      info.packets.push(...[3, 4, 5].map(i => ({ pts: 1001 * i, dts: 1001 * (i - 1), duration: 1001, flags: '__' })));
    } else if (mode === 'header changed') {
      info.streams[0].extradata_hash = 'SHA256:' + 'b'.repeat(64);
    } else if (mode === 'reorder delay') {
      for (const p of info.packets) p.dts -= 1001;
    } else if (mode === 'changed clock') {
      info.streams[0].time_base = '1/60000';
      info.streams[0].duration_ts *= 2;
      for (const p of info.packets) { p.dts *= 2; p.pts *= 2; p.duration *= 2; }
    }
    const corrupt = mode === 'bad movie' && !sample && args.at(-1).endsWith('movie.mp4');
    const counting = args.includes('-count_packets');
    const result = counting ? info.streams[0].nb_frames : JSON.stringify(corrupt ? {} : info);
    // execFile returns a child immediately. The packet counter must wait
    // for its close event even if the callback has already delivered data.
    const probe = Object.assign(new EventEmitter(), { pid: 12345, exitCode: null, signalCode: null });
    if (counting) openCounts++;
    setImmediate(() => {
      probe.exitCode = 0;
      reply(null, result, '');
      setImmediate(() => {
        if (counting) openCounts--;
        probe.emit('close', 0);
      });
    });
    return probe;
  });
  syncBuiltinESMExports();
  for (mode of ['ok', 'multi', 'header changed', 'reorder delay', 'changed clock', 'old', 'crash', 'short', 'bad movie', 'stall', 'abort', 'wrong colour']) {
    cancel = new AbortController();
    calls = retries = progress = 0;
    live = false;
    const testFormat = mode === 'wrong colour' ? { ...format, pix: 'scale=320:180:flags=lanczos,setsar=1,' + pix } : format;
    const render = encodeMetal(plan, file, { ...options, singlePart: mode === 'ok', format: testFormat,
      timeoutMs: 50, signal: cancel.signal, onFrame() { progress++; } });
    if (mode === 'abort') await assert.rejects(render, /user stopped/);
    else {
      await render;
      assert.equal(progress, 3, mode);
      assert.equal(readFileSync(file, 'utf8'), ['ok', 'multi'].includes(mode) ? 'native' : 'pipe', mode);
    }
    assert.equal(calls, mode === 'wrong colour' ? 0 : 1, mode);
    assert.equal(retries, ['ok', 'multi', 'abort'].includes(mode) ? 0 : 1, mode);
    assert.equal(calibrations, mode === 'wrong colour' ? 2 : 1, mode);
    assert.equal(live, false);
    assert.equal(openCounts, 0, mode);
    assert.deepEqual(readdirSync(dir), ['out.mp4']);
  }
});

const apple = process.platform === 'darwin' && process.arch === 'arm64';
test('Apple Silicon writes a part without the raw pipe, true to BT.709 bars and NTSC cuts, that joins one FFmpeg wrote',
  { skip: !apple, timeout: 150000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'openfilm-vt-native-'));
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const ffmpeg = args => child.execFileSync('ffmpeg', ['-v', 'error', '-xerror', ...args], { maxBuffer: 12 * 1024 ** 2 });
    const overlays = ['smptebars=size=320x180', 'color=red:s=320x180', 'color=blue:s=320x180'].map(input =>
      ffmpeg(['-f', 'lavfi', '-i', input, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-']).toString('base64'));
    const movie = { ...plan, overlays, overlayIndices: Array.from({ length: 24 }, (_, i) => Math.floor(i / 8)),
      frames: Array.from({ length: 24 }, () => []) };
    const direct = join(dir, 'direct.mp4');
    let progress = 0;
    // One part of several: taken only with the parameter sets and the decode clock that FFmpeg's have.
    const ok = await tryMetalDelivery(await metalExecutable(), movie, direct,
      { ...options, singlePart: false, onFrame() { progress++; } }, settings,
      (sample, file, test) => encodeMetal(sample, file, { ...test, singlePart: undefined }));
    assert.equal(ok, true, 'native helper must pass the probe, without falling back');
    assert.equal(progress, movie.frames.length);
    const reference = join(dir, 'reference.mp4');
    await encodeMetal(movie, reference, { ...options, singlePart: undefined });
    const decode = path => ffmpeg(['-i', path, '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-']);
    const size = movie.width * movie.height * 1.5;
    const expected = decode(reference);
    assert.equal(expected.length, size * movie.frames.length);
    const close = (actual, what) => {
      for (let frame = 0; frame < movie.frames.length; frame++) {
        let error = 0;
        for (let j = frame * size; j < (frame + 1) * size; j++) error += Math.abs(expected[j] - actual[j]);
        assert.ok(error / size < 2, what + ': decoded mean error at frame ' + frame + ' = ' + error / size);
      }
    };
    const actual = decode(direct);
    assert.equal(actual.length, expected.length);
    close(actual, 'direct');
    // Joined without encoding again, in either order, every frame decodes and stands where it did.
    for (const [i, order] of [[direct, reference], [reference, direct]].entries()) {
      const list = join(dir, 'parts-' + i + '.txt'), joined = join(dir, 'joined-' + i + '.mp4');
      writeFileSync(list, order.map(path => "file '" + path + "'\n").join(''));
      ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);
      const frames = decode(joined);
      assert.equal(frames.length, 2 * expected.length);
      close(frames.subarray(0, expected.length), 'joined first');
      close(frames.subarray(expected.length), 'joined second');
    }
  });
