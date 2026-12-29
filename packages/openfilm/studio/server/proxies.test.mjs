import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cudaProxyGraph, deferOptionalProxies, dragProxy, proxyScan, scrubWindow, ensurePlayback, ensureProxies, heavy, partsProxy, playType, proxySize, proxyVideoOptions, readyProxy, slowToScrub, sweepProxies, undecodable } from './proxies.mjs';
import { proxyQueue } from './proxy-queue.mjs';
import { encodeProxyGaps, previewPlaying, regularProxyClock, reusableProxyStorage, windowPlan } from './proxies.mjs';
import { renameWithRetry } from '../../src/media-tools.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('only exact constant-rate clocks can reuse a zero-anchored drag window', () => {
  const times = Array.from({ length: 1035 }, (_, i) => i * 1000);
  assert.equal(regularProxyClock(times, 30, 34.5, '1/30000'), true);
  assert.equal(regularProxyClock(times, 30, 34.516, '1/30000'), false);
  assert.equal(regularProxyClock(times, 30000 / 1001, 34.5, '1/30000'), false);
  for (const index of [0, 299, 300, 539, 540, 1034])
    assert.equal(regularProxyClock(times.with(index, times[index] + 1), 30, 34.5, '1/30000'), false);
});

test('a finished playhead proxy preserves the full source clock and key frames at both joins',
  { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), 'of-join-'));
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
    const rel = 'assets/footage.mp4';
    mkdirSync(join(root, 'assets'));
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=2048x1080:r=15:d=31',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', join(root, rel)]);
    const scan = proxyScan(root, [rel], { on: true, height: 540 }, new Map([[rel, null]]));
    let early = false;
    for (;;) {
      const { states, windows } = await scan([], true, [[rel, 14]]);
      assert.notEqual(states[rel].state, 'failed');
      if (states[rel].state === 'ready') break;
      if (windows.length) early = true;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.ok(early, 'the playhead window must be available before the full proxy');
    const probe = file => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_data_hash', 'sha256', '-show_entries', 'packet=pts_time,flags,data_hash', '-of', 'json', file])).packets;
    const full = probe(readyProxy(root, rel, 540));
    const window = probe(dragProxy(root, rel, 540, 11, 17));
    assert.deepEqual(full.map(p => Number(p.pts_time)).sort((a,b) => a-b),
      Array.from({ length: 465 }, (_, i) => Math.round(i * 1e6 / 15) / 1e6));
    if (window.length === 120 && full[150].data_hash === window[0].data_hash) {
      assert.ok(full[150].flags.includes('K') && full[270].flags.includes('K'));
      assert.deepEqual(full.slice(150,270).map(p => p.data_hash), window.map(p => p.data_hash));
    }
  });

test('short low-delay GOPs are confined to small interactive proxies', () => {
  const size = { w: 720, h: 1280 };
  const options = proxyVideoOptions('h264_nvenc', size, 29.97, 15);
  assert.equal(options[options.indexOf('-g') + 1], '6');
  assert.equal(options[options.indexOf('-b:v') + 1], '2762k');
  assert.deepEqual(options.slice(-4), ['-bf', '0', '-refs', '1']);
  for (const other of [proxyVideoOptions('h264_qsv', size, 30, 15),
    proxyVideoOptions('h264_nvenc', { w: 1920, h: 1080 }, 30, 15)]) {
    assert.equal(other[other.indexOf('-g') + 1], '15');
    assert.ok(!other.includes('-bf'));
  }
});

test('CUDA rotates reduced NV12 surfaces once and declines ambiguous display transforms', () => {
  const stream = { width: 3840, height: 2160, sample_aspect_ratio: '1:1', pix_fmt: 'yuv420p10le' };
  const portrait = { w: 720, h: 1280 }, landscape = { w: 1280, h: 720 };
  const matrix = (rotation, a, b, d, e) => ({ side_data_type: 'Display Matrix', rotation,
    displaymatrix: `00: ${a} ${b} 0\n01: ${d} ${e} 0\n02: 0 0 1073741824` });
  const graph = (m, size = portrait, props = {}) =>
    cudaProxyGraph({ ...stream, side_data_list: [m], ...props }, size);
  const left = matrix(90, 0, -65536, 65536, 0);
  const right = matrix(-90, 0, 65536, -65536, 0);
  const half = matrix(180, -65536, 0, 0, -65536);
  const scale = 'scale_cuda=1280:720:format=nv12';
  assert.deepEqual(cudaProxyGraph(stream, landscape), { input: ['-hwaccel_output_format', 'cuda'], filter: scale });
  assert.deepEqual(graph(left), {
    input: ['-hwaccel_output_format', 'cuda', '-noautorotate', '-display_rotation:v:0', '0'],
    filter: scale + ',transpose_cuda=cclock',
  });
  assert.equal(graph(right).filter, scale + ',transpose_cuda=clock');
  const phone = { ...stream, sample_aspect_ratio: undefined,
    side_data_list: [right, { side_data_type: 'Ambient viewing environment' }] };
  assert.deepEqual(cudaProxyGraph(phone, portrait), graph(right), 'a phone may omit SAR and carry HLG viewing metadata');
  assert.equal(cudaProxyGraph({ ...phone, sample_aspect_ratio: '2:1' }, portrait), null);
  assert.equal(cudaProxyGraph({ ...phone, side_data_list: [...phone.side_data_list, { side_data_type: 'Frame Cropping' }] }, portrait), null);
  assert.equal(graph(half, landscape).filter, scale + ',transpose_cuda=clock,transpose_cuda=clock');
  for (const m of [matrix(0, -65536, 0, 0, 65536), { ...right, rotation: 45 }, { ...left, displaymatrix: '' }])
    assert.equal(graph(m), null);
  for (const props of [{ tags: { rotate: 90 } }, { sample_aspect_ratio: '2:1' }, { pix_fmt: 'yuv422p10le' }])
    assert.equal(graph(right, portrait, props), null);
});

test('CUDA accepts only a single, explicitly HLG-compatible Dolby Vision base layer and validated geometry', () => {
  const portrait = { w: 720, h: 1280 };
  const camera = { codec_name: 'hevc', codec_tag_string: 'hvc1', profile: 'Main 10', pix_fmt: 'yuv420p10le',
    width: 3840, height: 2160, color_range: 'tv', color_primaries: 'bt2020', color_transfer: 'arib-std-b67', color_space: 'bt2020nc' };
  const dv = { side_data_type: 'DOVI configuration record', dv_profile: 8, dv_bl_signal_compatibility_id: 4,
    bl_present_flag: 1, el_present_flag: 0, rpu_present_flag: 1 };
  const matrix = { side_data_type: 'Display Matrix', rotation: -90,
    displaymatrix: '00: 0 65536 0\n01: -65536 0 0\n02: 141557760 0 1073741824' };
  const graph = (record, props = {}) => cudaProxyGraph({ ...camera,
    side_data_list: [record, matrix, { side_data_type: 'Ambient viewing environment' }], ...props }, portrait);
  assert.deepEqual(graph(dv), {
    input: ['-hwaccel_output_format', 'cuda', '-noautorotate', '-display_rotation:v:0', '0'],
    filter: 'scale_cuda=1280:720:format=nv12,transpose_cuda=clock',
  });
  for (const invalid of [{ dv_profile: 5 }, { dv_bl_signal_compatibility_id: 1 }, { dv_bl_signal_compatibility_id: undefined },
    { bl_present_flag: 0 }, { el_present_flag: 1 }, { el_present_flag: undefined }, { rpu_present_flag: 0 }])
    assert.equal(graph({ ...dv, ...invalid }), null);
  for (const invalid of [{ codec_name: 'h264' }, { codec_tag_string: 'dvh1' }, { profile: 'Main' }, { pix_fmt: 'yuv420p' },
    { color_transfer: 'smpte2084' }, { color_space: 'bt709' }, { color_primaries: undefined }, { color_range: 'pc' },
    { sample_aspect_ratio: '2:1' }, { side_data_list: [dv, dv, matrix] }, { side_data_list: [dv, matrix, matrix] },
    { side_data_list: [dv, { ...matrix, rotation: 90 }] }, { side_data_list: [dv, matrix, { side_data_type: 'Unknown' }] }])
    assert.equal(graph(dv, invalid), null);
});

// Keep children open until the test closes them. On Windows the old ffmpeg
// process still owns its output after the cancellation signal was sent.
function proxyFixture() {
  const control = { mode: 'on', room: true };
  const { jobs, drain } = proxyQueue(() => control.mode, () => control.room);
  const runs = [];
  const add = (name, opts = {}) => {
    const job = {
      state: 'waiting', source: { file: name, dev: 1, cache: 'D:/cache', timeline: true }, ...opts,
      make: (signal, run) => new Promise((resolve, reject) => runs.push({ name, signal, ...run, resolve, reject })),
    };
    jobs.set(name, job);
    return job;
  };
  return { add, drain, control, runs };
}
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test('the first drag window probes only a bounded interval and only after CUDA is available', async () => {
  const reads = [];
  const inspect = async (file, signal, range) => { reads.push(range); return null; };
  const plan = device => windowPlan('video.mp4', { w: 960, h: 540 }, [10, 18],
    { path: 'video.mp4', from: 11, to: 17 }, new AbortController().signal, device, inspect);
  for (const encoder of ['h264_amf', 'h264_qsv', null]) await plan([encoder, true]);
  await plan(['h264_nvenc', false]);
  assert.deepEqual(reads, []);
  await plan(['h264_nvenc', true]);
  assert.deepEqual(reads, [[10, 18]]);
});

test('window reuse requires two known local SSD volumes and follows the cache device', t => {
  const key = mkdtempSync(join(tmpdir(), 'of-storage-'));
  t.after(() => rmSync(key, { recursive: true, force: true }));
  const cacheDev = statSync(key).dev;
  const source = 'D:/source.mp4';
  const canReuse = (input, cache) => reusableProxyStorage(source, 123, key, (file, dev) => ({
    kind: file === source && dev === 123 ? input : file === key && dev === cacheDev ? cache : 'unknown',
  }));
  assert.equal(canReuse('ssd', 'ssd'), true);
  for (const kind of ['hdd', 'unknown', 'network']) {
    assert.equal(canReuse(kind, 'ssd'), false);
    assert.equal(canReuse('ssd', kind), false);
  }
});

test('playback and export interrupt the spare gap, then resume serially after both writers close', async t => {
  for (const playback of [true, false]) {
    const runs = [];
    const work = encodeProxyGaps(['a', 'b'], (piece, signal) => new Promise((resolve, reject) => {
      runs.push({ piece, signal, resolve, reject });
    }), new AbortController().signal, true);
    assert.equal(runs.length, 2);
    if (playback) previewPlaying('gap-test', true);
    const release = playback ? () => previewPlaying('gap-test', false) : deferOptionalProxies();
    t.after(release);
    assert.equal(runs[0].signal.aborted, false);
    assert.equal(runs[1].signal.aborted, true);
    runs[1].reject(runs[1].signal.reason);
    await nextTurn();
    assert.equal(runs.length, 2);
    runs[0].resolve();
    await nextTurn();
    if (!playback) {
      assert.equal(runs.length, 2);
      release();
      await nextTurn();
    }
    assert.deepEqual(runs.map(r => r.piece), ['a', 'b', 'b']);
    assert.equal(runs[2].signal.aborted, false);
    runs[2].resolve();
    await work;
    release();
  }
});

test('a failed gap cancels its sibling immediately and waits for close before fallback', async () => {
  for (const failed of [0, 1]) {
    const runs = [];
    let finished = false;
    const work = encodeProxyGaps([0, 1], (i, signal) => new Promise((_, reject) => {
      runs[i] = { signal, reject };
    }), new AbortController().signal, true).finally(() => { finished = true; });
    const failure = assert.rejects(work, /bad timestamp/);
    runs[failed].reject(new Error('bad timestamp'));
    await nextTurn();
    const sibling = runs[1 - failed];
    assert.equal(sibling.signal.aborted, true);
    assert.equal(finished, false);
    sibling.reject(new Error('closed'));
    await failure;
  }
});

test('a job held before encoding starts stays serial and cancellation prevents any retry', async t => {
  const stop = new AbortController();
  const runs = [];
  previewPlaying('held-test', true);
  t.after(() => previewPlaying('held-test', false));
  const work = encodeProxyGaps(['a', 'b'], piece => new Promise(resolve => runs.push({ piece, resolve })), stop.signal, true);
  await nextTurn();
  assert.equal(runs.length, 1);
  stop.abort();
  runs[0].resolve();
  await assert.rejects(work, { name: 'AbortError' });
  assert.equal(runs.length, 1);
});

test('only generated proxy gap files older than 24 hours are swept', async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-sweep-gaps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.openfilm/cache/proxies');
  mkdirSync(dir, { recursive: true });
  const base = '1234567890abcdef1234.mp4';
  const token = base + '-8ee355c3-f1c6-4bb0-9675-5918ae8d675a';
  const parts = ['-a.mp4', '-b.mp4', '-a.mp4.part.mp4', '-b.mp4.part.mp4', '.mp4', '.txt'].map(suffix => token + suffix);
  parts.push(base + '.part.mp4');
  const other = [token + '-c.mp4', token + '.txt.bak', token + '-a.mp4.part.webm',
    token.slice(1) + '.txt', token.replace('-4bb0-', '-7bb0-') + '.txt', base + '-notes.txt'];
  for (const name of [...parts, ...other]) writeFileSync(join(dir, name), 'x');
  const day = Date.now() + 864e5;
  assert.equal((await sweepProxies(root, { force: true, now: day - 1000 })).files, 0);
  assert.deepEqual(await sweepProxies(root, { force: true, now: day + 1000 }), { files: parts.length, bytes: parts.length });
  assert.deepEqual(readdirSync(dir).filter(f => f !== '.swept').sort(), other.sort());
});

test('only two eligible CUDA proxies of equal priority can overlap and the budget is checked again for each refill', async () => {
  const { add, drain, control, runs } = proxyFixture();
  const a = add('a'), b = add('b'), c = add('c');
  const d = add('bin'); d.source.timeline = false;
  drain();
  drain();
  assert.equal(runs.length, 1, 'the first file has not started a CUDA child');
  control.room = false;
  runs[0].cuda(true);
  assert.equal(runs.length, 1, 'no headroom or unsuitable storage');
  control.room = true;
  drain();
  runs[1].cuda(true);
  assert.deepEqual(runs.map(r => [r.name, r.extra]), [['a', false], ['b', true]]);
  control.room = false;
  runs[0].resolve(); await nextTurn();
  assert.equal(a.state, 'ready');
  assert.equal(c.state, 'waiting');
  control.room = true;
  drain();
  runs[2].cuda(true);
  assert.equal(c.state, 'making');
  runs[1].resolve(); await nextTurn();
  assert.equal(b.state, 'ready');
  assert.equal(d.state, 'waiting', 'a bin-only video cannot jump ahead of a timeline clip');
  runs[2].resolve(); await nextTurn();
  assert.equal(runs[3].extra, false);
  runs[3].resolve(); await nextTurn();
  assert.equal(d.state, 'ready');
});

test('a rejected second session retries alone without disturbing the first or looping on failed media', async () => {
  const { add, drain, runs } = proxyFixture();
  const a = add('a'), b = add('b');
  drain();
  runs[0].cuda(true);
  runs[1].reject(new Error('NVENC session busy')); await nextTurn();
  drain();
  assert.equal(runs.length, 2);
  assert.equal(b.state, 'waiting');
  assert.equal(runs[0].signal.aborted, false);
  runs[0].resolve(); await nextTurn();
  assert.equal(a.state, 'ready');
  assert.equal(runs[2].extra, false);
  runs[2].reject(new Error('bad frame\nConversion failed!')); await nextTurn();
  drain();
  assert.equal(b.state, 'failed');
  assert.equal(b.reason, 'bad frame');
  assert.equal(runs.length, 3);
});

test('playback and export keep one write, then a mandatory compatibility copy preempts both optional sessions', async () => {
  const { add, drain, control, runs } = proxyFixture();
  const a = add('a'), b = add('b');
  drain(); runs[0].cuda(true);
  control.mode = 'held';
  drain();
  assert.deepEqual(runs.map(r => r.signal.aborted), [false, true]);
  runs[1].reject(Error('stopped')); await nextTurn();
  assert.equal(b.state, 'waiting');
  control.mode = 'on'; drain();
  assert.equal(runs[2].name, 'b');
  const required = add('phone', { needed: true });
  drain();
  assert.equal(runs[0].signal.aborted, true);
  assert.equal(runs[2].signal.aborted, true);
  runs[0].reject(Error('stopped')); await nextTurn();
  assert.equal(required.state, 'waiting', 'the other child still owns its part');
  runs[2].reject(Error('stopped')); await nextTurn();
  assert.equal(runs[3].name, 'phone');
  control.mode = 'off'; drain();
  assert.equal(runs[3].signal.aborted, false);
  runs[3].resolve(); await nextTurn();
  assert.deepEqual([a.state, b.state, required.state], ['waiting', 'waiting', 'ready']);
  control.mode = 'on'; drain(); runs[4].cuda(true);
  control.mode = 'off'; drain();
  assert.deepEqual(runs.slice(4).map(r => r.signal.aborted), [true, true]);
  for (const run of runs.slice(4)) run.reject(Error('stopped'));
  await nextTurn();
  assert.deepEqual([a.state, b.state], ['waiting', 'waiting']);
});

test('heavy footage: past 1080p, or not 8-bit H.264, VP8/9 or AV1', () => {
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'h264', pixfmt: 'yuv420p' }), false);
  assert.equal(heavy({ width: 1080, height: 1920, codec: 'h264', pixfmt: 'yuv420p' }), false, 'a phone\'s 1080p, upright');
  assert.equal(heavy({ width: 3840, height: 2160, codec: 'h264', pixfmt: 'yuv420p' }), true);
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'prores', pixfmt: 'yuv422p10le' }), true);
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'hevc', pixfmt: 'yuv420p' }), true);
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'h264', pixfmt: 'yuv420p10le' }), true);
  assert.equal(heavy({ codec: 'mp3' }), false, 'a sound');
});

test('the editor is asked whether its browser decodes footage not every browser does, by its codec string', () => {
  assert.equal(playType({ codec: 'h264', pixfmt: 'yuv420p', profile: 'High', level: 51 }), null, 'decoded anywhere');
  assert.equal(playType({ codec: 'vp9', pixfmt: 'yuv420p10le' }), null);
  assert.equal(playType({ codec: 'hevc', pixfmt: 'yuv420p10le', profile: 'Main 10', level: 150 }), 'video/mp4; codecs="hvc1.2.4.L150.B0"', 'DJI 4K 10-bit');
  assert.equal(playType({ codec: 'hevc', pixfmt: 'yuv420p', profile: 'Main', level: 123 }), 'video/mp4; codecs="hvc1.1.6.L123.B0"');
  assert.equal(playType({ codec: 'h264', pixfmt: 'yuv420p10le', profile: 'High 10', level: 51 }), 'video/mp4; codecs="avc1.6E0033"');
  assert.equal(playType({ codec: 'prores', pixfmt: 'yuv422p10le', profile: 'HQ' }), 'video/quicktime; codecs="apch"');
  assert.equal(playType({ codec: 'mpeg2video', pixfmt: 'yuv420p' }), '', 'no browser plays it');
});

test('a proxy is its height on the short side, even, the shape kept, never larger than the footage', () => {
  assert.deepEqual(proxySize(3840, 2160, 720), { w: 1280, h: 720 });
  assert.deepEqual(proxySize(2160, 3840, 720), { w: 720, h: 1280 });
  assert.deepEqual(proxySize(4096, 2160, 540), { w: 1024, h: 540 });
  assert.deepEqual(proxySize(1280, 720, 1080), { w: 1280, h: 720 });
});

test('heavy footage waits for all exports before its optional proxy and keeps the same frame clock', { skip: !hasFfmpeg && 'no ffmpeg' }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-'));
  mkdirSync(join(root, 'assets'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=2560x1440:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(root, 'assets', 'big.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(root, 'assets', 'small.mp4')]);
  const resume = deferOptionalProxies(), other = deferOptionalProxies();
  t.after(() => { resume(); other(); });
  const first = await ensureProxies(root, ['assets/big.mp4', 'assets/small.mp4'], 540);
  assert.deepEqual(Object.keys(first), ['assets/big.mp4']);
  assert.equal(first['assets/big.mp4'].state, 'waiting');
  resume();
  resume();
  assert.equal((await ensureProxies(root, ['assets/big.mp4'], 540))['assets/big.mp4'].state, 'waiting');
  other();
  let states = first;
  for (const end = Date.now() + 30_000; states['assets/big.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 100));
    states = await ensureProxies(root, ['assets/big.mp4'], 540);
  }
  assert.equal(states['assets/big.mp4'].state, 'ready');
  const proxy = readyProxy(root, 'assets/big.mp4', 540);
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames,codec_name', '-of', 'json', proxy]).toString()).streams[0];
  assert.deepEqual([info.width, info.height, info.codec_name, Number(info.nb_read_frames)], [960, 540, 'h264', 25]);
  assert.equal(readyProxy(root, 'assets/big.mp4', 720), null, 'another height is another proxy');
});

test('footage the editor cannot decode gets its proxy first, proxies on or off; off, no other is made', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-'));
  mkdirSync(join(root, 'assets'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=3840x2160:rate=30:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', join(root, 'assets', 'long.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(root, 'assets', 'phone.mp4')]);
  const all = ['assets/long.mp4', 'assets/phone.mp4'];
  await ensureProxies(root, all, 540);
  /* said not to decode: made first, the heavy one's stopped and made after */
  let states = await ensureProxies(root, all, 540, { undecoded: ['assets/phone.mp4'] });
  assert.equal(states['assets/phone.mp4'].needed, true);
  assert.ok(undecodable(root, 'assets/phone.mp4'));
  assert.ok(!undecodable(root, 'assets/long.mp4'));
  for (const end = Date.now() + 30_000; states['assets/phone.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 50));
    states = await ensureProxies(root, all, 540);
  }
  assert.deepEqual(states['assets/phone.mp4'], { state: 'ready', needed: true });
  assert.notEqual(states['assets/long.mp4'].state, 'ready', 'the needed one came first');
  /* off: only what the browser cannot decode is asked for, at another height too; the heavy one is left out */
  states = await ensureProxies(root, all, 720, { on: false });
  assert.deepEqual(Object.keys(states), ['assets/phone.mp4']);
  for (const end = Date.now() + 30_000; states['assets/phone.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 50));
    states = await ensureProxies(root, all, 720, { on: false });
  }
  assert.ok(readyProxy(root, 'assets/phone.mp4', 720));
  assert.equal(readyProxy(root, 'assets/long.mp4', 720), null);
  /* on again: the heavy one is made */
  for (const end = Date.now() + 60_000; states['assets/long.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 100));
    states = await ensureProxies(root, all, 540);
  }
  assert.equal(states['assets/long.mp4'].state, 'ready');
});

test('footage slow to scrub: H.264 whose key frames are far apart on a large picture', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-scrub-'));
  mkdirSync(join(root, 'assets'));
  const make = (name, size, gop, codec = 'libx264') => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=30:duration=3`,
    '-c:v', codec, ...(codec === 'libx264' ? ['-preset', 'ultrafast'] : ['-deadline', 'realtime']), '-g', String(gop), '-pix_fmt', 'yuv420p', join(root, 'assets', name)]);
  make('far.mp4', '1080x1920', 60);
  make('near.mp4', '1080x1920', 10);
  make('small.mp4', '320x240', 90);
  make('far.webm', '1080x1920', 60, 'libvpx-vp9');
  const facts = (w, h, codec = 'h264') => ({ width: w, height: h, codec, pixfmt: 'yuv420p' });
  assert.equal(await slowToScrub(root, 'assets/far.mp4', facts(1080, 1920)), true, 'a key frame every 2 s at 1080p');
  assert.equal(await slowToScrub(root, 'assets/near.mp4', facts(1080, 1920)), false, 'three key frames a second');
  assert.equal(await slowToScrub(root, 'assets/small.mp4', facts(320, 240)), false, 'small enough to decode from far');
  assert.equal(await slowToScrub(root, 'assets/far.webm', facts(1080, 1920, 'vp9')), false, 'not H.264: it may have an alpha a proxy would lose');
});

test('Windows MJPEG AVI proxy converts the actual color bars and declares limited BT.709',
  { skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 30000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), 'of-mjpeg-proxy-'));
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
    const rel = 'color bars.avi', input = join(root, rel);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'smptebars=s=960x540:r=24:d=0.5',
      '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '2', input]);
    for (const end = Date.now() + 20000; Date.now() < end;) {
      const state = await ensurePlayback(root, rel, 540);
      if (state.state === 'ready' || state.state === 'failed') break;
      await new Promise(r => setTimeout(r, 80));
    }
    const output = readyProxy(root, rel, 540);
    assert.ok(output);
    const tags = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=color_space,color_range,color_primaries,color_transfer,nb_frames', '-of', 'json', output], { encoding: 'utf8' })).streams[0];
    assert.deepEqual(tags, { color_space: 'bt709', color_range: 'tv', color_primaries: 'bt709', color_transfer: 'bt709', nb_frames: '12' });
    const rgb = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=240:135:flags=area',
      '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    const before = rgb(input), after = rgb(output);
    assert.equal(after.length, before.length);
    const error = before.reduce((total, v, i) => total + Math.abs(v - after[i]), 0) / before.length;
    assert.ok(error < 5, 'Mean color error: ' + error);
  });

test('a required ProRes 4444 copy still runs during export and keeps transparency', { skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  t.after(deferOptionalProxies());
  const root = mkdtempSync(join(tmpdir(), 'of-alpha-proxy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rel = 'transparent.mov';
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red@0.25:s=64x64:r=10:d=0.3,format=yuva444p10le',
    '-c:v', 'prores_ks', '-profile:v', '4444', join(root, rel)]);
  let state;
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    state = await ensurePlayback(root, rel, 540);
    if (state.state === 'ready' || state.state === 'failed') break;
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.equal(state?.state, 'ready', state?.reason);
  const copy = readyProxy(root, rel, 540);
  assert.match(copy, /\.webm$/);
  const alpha = execFileSync('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', copy, '-frames:v', '1', '-vf', 'alphaextract', '-f', 'rawvideo', '-']);
  assert.equal(alpha.length, 64 * 64);
  assert.ok(alpha.every((value) => value >= 60 && value <= 68), 'the quarter-opaque frame keeps its alpha');
});

test('a proxy says what it is a proxy of; the one of footage changed since is swept a day on, the one in use a month after its last use', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-swept-'));
  const DAY = 864e5;
  try {
    mkdirSync(join(root, 'assets'));
    const footage = join(root, 'assets', 'big.mp4');
    const shoot = (/** @type {number} */ seconds) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=2560x1440:rate=25:duration=${seconds}`, '-pix_fmt', 'yuv420p', footage]);
    const made = async () => {
      for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
        if ((await ensureProxies(root, ['assets/big.mp4'], 540))['assets/big.mp4']?.state === 'ready') break;
      }
      return /** @type {string} */ (readyProxy(root, 'assets/big.mp4', 540));
    };
    /* what is kept there but the notes of the proxies' use and of the folder's last sweep */
    const kept = () => readdirSync(join(root, '.openfilm/cache/proxies')).filter((f) => !f.endsWith('.used') && f !== '.swept');
    shoot(1);
    const first = await made();
    const was = statSync(footage);
    const note = JSON.parse(readFileSync(`${first}.used`, 'utf8'));
    assert.equal(realpathSync(note.file), realpathSync(footage));
    assert.deepEqual({ ...note, file: '' }, { v: 3, file: '', id: `${was.dev}:${was.ino}`, size: was.size, mtimeMs: Math.round(was.mtimeMs) });

    /* the footage is made again in place: its proxy is another, and the one before can't be used again */
    shoot(2);
    const second = await made();
    assert.notEqual(second, first);
    const bytes = statSync(first).size;
    assert.deepEqual(await sweepProxies(root, { force: true }), { files: 0, bytes: 0 }, 'not the day it was last used');
    assert.deepEqual(await sweepProxies(root, { force: true, now: Date.now() + 2 * DAY }), { files: 1, bytes });
    assert.equal(existsSync(`${first}.used`), false);
    assert.deepEqual(kept(), [second.split(/[\\/]/).pop()]);
    assert.equal(readyProxy(root, 'assets/big.mp4', 540), second);

    /* its footage gone (a disk not plugged in, for all a sweep knows), it is kept for its month, no longer */
    rmSync(footage);
    assert.equal((await sweepProxies(root, { force: true, now: Date.now() + 20 * DAY })).files, 0);
    assert.equal((await sweepProxies(root, { force: true, now: Date.now() + 32 * DAY })).files, 1);
    assert.deepEqual(kept(), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a proxy keeps each frame at its time when the footage\'s frames are not on its frame rate\'s grid (30.3 a second, as screen recordings are)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-vfr-'));
  try {
    mkdirSync(join(root, 'assets'));
    const footage = join(root, 'assets', 'big.mp4');
    /* past 1080p, its frames 32 and 34 ms apart in turn, said to be 30 a second */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=2560x1440:rate=1000/33', '-t', '2', '-vf', 'settb=1/30000,setpts=PTS+if(mod(N\\,2)\\,30\\,0)',
      '-fps_mode', 'passthrough', '-enc_time_base', '1/30000', '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', footage]);
    for (const end = Date.now() + 60_000; (await ensureProxies(root, ['assets/big.mp4'], 540))['assets/big.mp4']?.state !== 'ready' && Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const times = (/** @type {string} */ file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map(Number).sort((x, y) => x - y);
    assert.deepEqual(times(/** @type {string} */ (readyProxy(root, 'assets/big.mp4', 540))), times(footage));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a long video the film plays parts of gets a proxy of those parts, each frame where it is in the file, given only for a part it holds', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 240_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-parts-'));
  const DAY = 864e5;
  try {
    mkdirSync(join(root, 'assets'));
    const footage = join(root, 'assets', 'long.mp4');
    /* eleven minutes, a key frame every 10 s (slow to scrub), at 30.3 frames a second as a screen recording is */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1000/33', '-t', '660', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-g', '300', '-keyint_min', '300', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', footage]);
    const ready = async (/** @type {Map<string, [number, number][] | null>} */ played) => {
      let states = await ensureProxies(root, ['assets/long.mp4'], 360, { played });
      for (const end = Date.now() + 120_000; states['assets/long.mp4']?.state !== 'ready' && Date.now() < end;) {
        await new Promise((r) => setTimeout(r, 100));
        states = await ensureProxies(root, ['assets/long.mp4'], 360, { played });
      }
      return states['assets/long.mp4']?.state;
    };
    assert.equal(await ready(new Map([['assets/long.mp4', [[100, 102], [400.05, 401.5]]]])), 'ready');
    assert.equal(readyProxy(root, 'assets/long.mp4', 360), null, 'none of all of it');
    const first = /** @type {string} */ (partsProxy(root, 'assets/long.mp4', 360, 100, 102));
    assert.match(first, /-p[0-9a-f]{8}\.mp4$/);
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 400.05, 401.5), first);
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 200, 201), null, 'not for a part it does not hold');
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 101, 105), null, 'nor for one that runs past it');
    const times = (/** @type {string} */ file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map(Number).sort((x, y) => x - y);
    const inParts = (/** @type {number[]} */ all) => all.filter((t) => (t >= 99 && t < 103) || (t >= 399.05 && t < 402.5));
    assert.deepEqual(inParts(times(first)), inParts(times(footage)), 'its frames where they are in the file');
    assert.equal(times(first).at(-1), times(footage).at(-1), 'as long as the file');
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,height,has_b_frames', '-of', 'json', first]).toString()).streams;
    assert.deepEqual(info.map((/** @type {any} */ st) => [st.codec_type, st.height, st.has_b_frames]), [['video', 360, 0]], 'its picture alone, at the proxies\' size');
    /* the film plays another part: a proxy of the parts it plays now */
    assert.equal(await ready(new Map([['assets/long.mp4', [[200, 201]]]])), 'ready');
    const second = /** @type {string} */ (partsProxy(root, 'assets/long.mp4', 360, 200, 201));
    assert.ok(second && second !== first);
    /* a film that plays all of it (a clip with no end), or more than a proxy of parts would hold: a proxy of all of it */
    assert.ok(['waiting', 'making'].includes(/** @type {string} */ ((await ensureProxies(root, ['assets/long.mp4'], 360, { played: new Map([['assets/long.mp4', null]]) }))['assets/long.mp4']?.state)));
    await ensureProxies(root, ['assets/long.mp4'], 360, { on: false });
    /* each goes once a day passes unused */
    const swept = await sweepProxies(root, { force: true, now: Date.now() + 2 * DAY });
    assert.equal(swept.files, 2);
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 200, 201), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('renameWithRetry retries transient Windows file locks, fails fast on other errors, and honors AbortSignal', async () => {
  let attempts = 0;
  await renameWithRetry('part.mp4', 'out.mp4', undefined, {
    delayMs: 1,
    rename: () => {
      attempts += 1;
      if (attempts < 3) {
        const err = /** @type {NodeJS.ErrnoException} */ (new Error('locked'));
        err.code = attempts === 1 ? 'EPERM' : 'EBUSY';
        throw err;
      }
    },
  });
  assert.equal(attempts, 3, 'succeeds after transient EPERM and EBUSY locks');

  let enoentAttempts = 0;
  await assert.rejects(renameWithRetry('missing.mp4', 'out.mp4', undefined, {
    delayMs: 1,
    rename: () => {
      enoentAttempts += 1;
      const err = /** @type {NodeJS.ErrnoException} */ (new Error('missing'));
      err.code = 'ENOENT';
      throw err;
    },
  }), { code: 'ENOENT' });
  assert.equal(enoentAttempts, 1, 'does not retry non-lock errors');

  const stop = new AbortController();
  let abortAttempts = 0;
  await assert.rejects(renameWithRetry('part.mp4', 'out.mp4', stop.signal, {
    delayMs: 1,
    rename: () => {
      abortAttempts += 1;
      stop.abort(new Error('cancelled'));
      const err = /** @type {NodeJS.ErrnoException} */ (new Error('locked'));
      err.code = 'EACCES';
      throw err;
    },
  }), /cancelled/);
  assert.equal(abortAttempts, 1, 'stops retrying once aborted');
});

test('VideoToolbox makes small interactive proxies without reordering, leaving larger copies unchanged', () => {
  const small = proxyVideoOptions('h264_videotoolbox', { w: 720, h: 1280 }, 30, 15);
  assert.equal(small[small.indexOf('-g') + 1], '6');
  assert.equal(small[small.indexOf('-bf') + 1], '0');
  assert.ok(!small.includes('-refs'));
  assert.ok(!proxyVideoOptions('h264_videotoolbox', { w: 1080, h: 1920 }, 30, 15).includes('-bf'));
});

test('drag windows group neighbouring samples, include preroll and never extend past the source', () => {
  for (const t of [-1, NaN, Infinity, 30]) assert.equal(scrubWindow(t, 30), null);
  assert.equal(scrubWindow(0, 29), null);
  assert.deepEqual(scrubWindow(0, 30), { from: 0, to: 6, parts: [[0, 7]] });
  assert.deepEqual(scrubWindow(14, 30), { from: 11, to: 17, parts: [[10, 18]] });
  assert.deepEqual(scrubWindow(15.9, 30), scrubWindow(14, 30));
  assert.deepEqual(scrubWindow(29.9, 30), { from: 27, to: 30, parts: [[26, 30]] });
});

test('drag proxies go before full optional jobs, after required copies and only when playback is idle', async () => {
  const { add, drain, control, runs } = proxyFixture();
  add('whole');
  add('playhead', { window: true });
  add('required', { needed: true });
  control.mode = 'held';
  drain();
  assert.deepEqual(runs.map(r => r.name), ['required']);
  runs[0].resolve(); await nextTurn();
  assert.equal(runs.length, 1);
  control.mode = 'on'; drain();
  assert.equal(runs[1].name, 'playhead');
  runs[1].reject(new Error('no preroll')); await nextTurn();
  assert.equal(runs[2].name, 'whole');
  runs[2].resolve(); await nextTurn();
});

test('two CUDA windows can share a session budget, but a whole clip cannot start beside the last window', async () => {
  const { add, drain, runs, control } = proxyFixture();
  const whole = add('whole');
  add('left', { window: true });
  const right = add('right', { window: true });
  drain();
  assert.deepEqual(runs.map(r => r.name), ['left']);
  runs[0].cuda(true); runs[1].cuda(true);
  assert.deepEqual(runs.map(r => [r.name, r.extra]), [['left', false], ['right', true]]);
  runs[0].resolve(); await nextTurn();
  assert.equal(whole.state, 'waiting');
  control.mode = 'held'; drain();
  assert.equal(runs[1].signal.aborted, true, 'a speculative window yields to playback and export');
  runs[1].reject(new Error('stopped')); await nextTurn();
  assert.equal(right.state, 'waiting');
  assert.equal(whole.state, 'waiting');
  control.mode = 'on'; drain();
  assert.equal(runs[2].name, 'right');
  assert.equal(runs[2].extra, false);
  runs[2].resolve(); await nextTurn();
  assert.equal(runs[3].name, 'whole');
  runs[3].resolve(); await nextTurn();
});

test('only a dedicated drag load can read a playhead window, scoped to the source and resolution',
  { skip: !hasFfmpeg && 'no ffmpeg', timeout: 90_000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), 'of-windows-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = 'assets/camera.mp4';
    mkdirSync(join(root, 'assets'));
    execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=s=2048x1080:r=4:d=32','-c:v','libx264','-preset','ultrafast','-g','8',join(root,path)]);
    const scan = proxyScan(root, [path], { on: true, height: 540 }, new Map([[path, null]]));
    const focus = [['outside.mp4', 9], [path, 14]];
    const first = await scan([], true, focus);
    assert.deepEqual(first.windows, []);
    assert.equal(first.states[path].state, 'waiting');
    for (let i = 0; i < 600; i++) {
      const { states } = await scan([], true, focus);
      if (states[path].state === 'ready') break;
      assert.notEqual(states[path].state, 'failed');
      await new Promise(r => setTimeout(r, 50));
    }
    const copy = dragProxy(root, path, 540, 11, 17);
    assert.ok(copy && existsSync(copy));
    const { packets, streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'stream=codec_type,width,height,start_time:packet=pts_time', '-of', 'json', copy]));
    assert.equal(streams.length, 1);
    assert.equal(streams[0].codec_type, 'video');
    assert.equal(streams[0].height, 540);
    assert.equal(Number(streams[0].start_time), 0);
    const displayed = packets.map(p => Number(p.pts_time)).filter(t => t >= 11 && t < 17).sort((a,b) => a-b);
    assert.deepEqual(displayed, Array.from({length: 24}, (_, i) => 11 + i / 4), 'the visible window follows the source clock, even at a nonzero trim');
    assert.notEqual(copy, readyProxy(root, path, 540));
    assert.ok(readyProxy(root, path, 540));
    assert.equal(partsProxy(root, path, 540, 12, 15), null);
    assert.equal(dragProxy(root, path, 720, 11, 17), null);
    assert.equal(dragProxy(root, path, 540, 12, 17), null);
    assert.equal(dragProxy(root, path, 540, -1, 6), null);
    assert.equal(dragProxy(root, path, 540, 0, Infinity), null);
    rmSync(join(root, path));
    assert.equal(dragProxy(root, path, 540, 11, 17), null);
  });

test('a medium-length camera trim skips the full transcode only with verified preroll', {
  skip: !hasFfmpeg && 'no ffmpeg', timeout: 90_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-window-clock-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets'));
  for (const sparse of [false, true]) {
    const rel = 'assets/' + (sparse ? 'sparse' : 'regular') + '.mp4';
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=2048x1080:r=4:d=32',
      ...(sparse ? ['-vf', 'select=lt(t\\,7)+gte(t\\,21)', '-fps_mode', 'passthrough'] : []),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '8', join(root, rel)]);
    const scan = proxyScan(root, [rel], { on: true, height: 540 }, new Map([[rel, [[14, 15]]]]));
    let status;
    for (let i = 0; i < 600; i++) {
      const { states, windows } = await scan([], true, [[rel, 14]]);
      assert.deepEqual(windows, []);
      status = states[rel].state;
      if (status === 'ready' || status === 'failed') break;
      await new Promise(r => setTimeout(r, 50));
    }
    assert.equal(status, 'ready');
    assert.equal(Boolean(readyProxy(root, rel, 540)), sparse);
    assert.equal(Boolean(partsProxy(root, rel, 540, 14, 15)), !sparse);
    assert.equal(dragProxy(root, rel, 540, 11, 17), null);
  }
});
