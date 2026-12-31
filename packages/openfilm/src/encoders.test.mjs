import { legacyMpegColor, playbackColor, playbackColorKey, playbackColorTarget } from './encoders.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireNvencSlot, chipDelivery, mp4ChipDelivery, HEVC_709, colorTagsOf, cudaScale, decoderCandidates, encoders, h264ColorTags, hardwareDecoding, hardwareEncoder, hardwareOptions, holdsQuality, nvencBusy, onTheChip, proresOptions, unheld, withNvencSlot } from './encoders.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };

test('MP4 metadata follows the selected hardware codec in quality and bitrate modes', () => {
  for (const maker of ['nvenc', 'qsv', 'amf']) {
    for (const quality of ['high', undefined]) {
      const hevc = mp4ChipDelivery('hevc_' + maker, 8e6, { gop: 48, quality });
      assert.deepEqual(hevc.tag, ['-tag:v', 'hvc1', ...HEVC_709]);
      assert.match(hevc.tag.at(-1), /^hevc_metadata=/);
      if (quality) assert.ok(hevc.ceiling.video.includes('hvc1'));
      const h264 = mp4ChipDelivery('h264_' + maker, 8e6, { gop: 48, quality });
      assert.equal(h264.tag, undefined);
      assert.ok(!h264.video.includes('hvc1'));
    }
  }
});

test('each graphics chip\'s encoder gets a bitrate it keeps to, a key frame interval when asked, and HEVC tagged for Apple players', () => {
  for (const encoder of ['h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf', 'hevc_videotoolbox', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_mf']) {
    const options = hardwareOptions(encoder, 8e6);
    assert.deepEqual(options.slice(0, 2), ['-c:v', encoder]);
    assert.equal(options[options.indexOf('-b:v') + 1], '8000k', encoder);
    assert.equal(options.includes('hvc1'), encoder.startsWith('hevc_'), encoder);
    assert.ok(!options.includes('-g'), `${encoder}: its own interval unless asked`);
    const keyed = hardwareOptions(encoder, 8e6, { gop: 59.94 });
    assert.equal(keyed[keyed.indexOf('-g') + 1], '60', encoder);
  }
  assert.ok(hardwareOptions('h264_mf', 8e6).join(' ').includes('-hw_encoding 1'), 'never Windows\' software encoder');
});

test('each maker\'s encoder is held to a quality in its own way, the better the quality asked; Windows\' own keeps its bitrate', () => {
  const flag = { videotoolbox: '-q:v', nvenc: '-cq', qsv: '-global_quality', amf: '-qvbr_quality_level' };
  for (const [maker, option] of Object.entries(flag)) {
    for (const codec of ['h264', 'hevc']) {
      const encoder = `${codec}_${maker}`;
      const high = hardwareOptions(encoder, 8e6, { gop: 60, quality: 'high' });
      const standard = hardwareOptions(encoder, 8e6, { gop: 60, quality: 'standard' });
      assert.deepEqual(high.slice(0, 2), ['-c:v', encoder]);
      const [h, s] = [high, standard].map((options) => Number(options[options.indexOf(option) + 1]));
      assert.ok(Number.isFinite(h) && Number.isFinite(s), `${encoder}: ${option}`);
      /* the Mac's is a share of its best; the others count down to the best */
      assert.ok(maker === 'videotoolbox' ? h > s : h < s, `${encoder}: high is the better picture`);
      assert.equal(high[high.indexOf('-g') + 1], '60', encoder);
      assert.equal(high.includes('hvc1'), codec === 'hevc', encoder);
      /* no average bitrate to spend on a frame with nothing in it; AMD's is the most it may come to */
      const average = high.includes('-b:v') ? high[high.indexOf('-b:v') + 1] : null;
      assert.equal(average, maker === 'nvenc' ? '0' : maker === 'amf' ? '8000k' : null, encoder);
    }
  }
  /* the ceiling, where the encoder takes one with a quality */
  assert.equal(hardwareOptions('h264_nvenc', 8e6, { quality: 'high' }).join(' ').includes('-maxrate 12000k'), true);
  assert.equal(hardwareOptions('h264_videotoolbox', 8e6, { quality: 'high' }).includes('-maxrate'), false, 'the Mac\'s draws worse under one');
  assert.deepEqual(hardwareOptions('h264_mf', 8e6, { quality: 'high' }), hardwareOptions('h264_mf', 8e6), 'Media Foundation holds none');
});

test('which encoders can be held to a quality: H.264 and HEVC on a chip that takes it, never ProRes, Windows\' own or the processor\'s', ffmpeg, async () => {
  for (const encoder of ['prores_videotoolbox', 'h264_mf', 'hevc_mf', 'libx264']) assert.equal(await holdsQuality(encoder), false, encoder);
  const have = await encoders();
  /* Apple silicon's media engine takes a quality; an Intel Mac's does not, and is given its bitrate */
  if (process.platform === 'darwin' && process.arch === 'arm64' && have.has('h264_videotoolbox')) assert.equal(await holdsQuality('h264_videotoolbox'), true);
  /* an encoder this ffmpeg has not, or with no chip behind it, is not held to one */
  if (!have.has('h264_nvenc')) assert.equal(await holdsQuality('h264_nvenc'), false);
  /* one that gave up while held is given its bitrate from then on */
  unheld('hevc_videotoolbox');
  assert.equal(await holdsQuality('hevc_videotoolbox'), false);
});

test('HEVC Main 10 needs its own ten-bit trial even when eight-bit NVENC works', async t => {
  const calls = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    calls.push(args);
    done(args.includes('main10') ? new Error('10 bit encode not supported') : null);
  });
  syncBuiltinESMExports();
  try {
    const fresh = await import('./encoders.mjs?main10');
    const ordinary = () => fresh.hardwareEncoder('hevc', new Set(['hevc_nvenc']), 'win32');
    assert.equal(await ordinary(), 'hevc_nvenc');
    assert.deepEqual(await Promise.all([fresh.nvencMain10(), fresh.nvencMain10()]), [false, false]);
    assert.equal(await ordinary(), 'hevc_nvenc');
    assert.equal(calls.length, 2);
    const trial = calls[1];
    assert.match(trial[trial.indexOf('-i') + 1], /,format=p010le$/);
    assert.equal(trial[trial.indexOf('-pix_fmt') + 1], '+p010le');
    assert.equal(trial[trial.indexOf('-c:v') + 1], 'hevc_nvenc');
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('AMF quality trials and retries at small sizes leave full-size exports alone', async (t) => {
  const trials = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const input = args[args.indexOf('-i') + 1];
    trials.push([args[args.indexOf('-c:v') + 1], input]);
    done(input.includes('320x180') ? new Error('encoder init failed') : null);
  });
  syncBuiltinESMExports();
  try {
    const fresh = await import('./encoders.mjs?small-amf');
    const small = { w: 320, h: 180 }, larger = { w: 320, h: 240 };
    for (const codec of ['h264_amf', 'hevc_amf']) {
      assert.equal(await fresh.holdsQuality(codec, small), false);
      assert.equal(await fresh.holdsQuality(codec, small), false);
      assert.equal(await fresh.holdsQuality(codec, larger), true);
      assert.equal(await fresh.holdsQuality(codec, { w: 1920, h: 1080 }), true);
      fresh.unheld(codec, larger);
      assert.equal(await fresh.holdsQuality(codec, larger), false);
      assert.equal(await fresh.holdsQuality(codec), true);
      assert.deepEqual(trials.splice(0), ['320x180', '320x240', '640x360'].map(s => [codec, `testsrc2=size=${s}:rate=30`]));
    }
    for (const codec of ['h264_nvenc', 'hevc_qsv', 'h264_videotoolbox']) {
      assert.equal(await fresh.holdsQuality(codec, small), true);
      assert.equal(await fresh.holdsQuality(codec), true);
      assert.deepEqual(trials.splice(0), [[codec, 'testsrc2=size=640x360:rate=30']]);
    }
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Windows quality selection skips only the redundant rate trial and remembers failed modes', async (t) => {
  const trials = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const codec = args[args.indexOf('-c:v') + 1];
    const quality = ['-qvbr_quality_level', '-cq', '-global_quality'].some(flag => args.includes(flag));
    trials.push([codec, quality]);
    done(quality && args.includes('testsrc2=size=320x180:rate=30') ? new Error('unsupported') : null);
  });
  syncBuiltinESMExports();
  try {
    const fresh = await import('./encoders.mjs?amf-first');
    const full = { w: 1920, h: 1080 }, small = { w: 320, h: 180 };
    const select = (codec, size, ...names) => fresh.hardwareEncoder(codec, new Set(names), 'win32', size);
    for (const preferred of ['h264_nvenc', 'h264_qsv']) {
      const choose = () => select('h264', full, 'h264_amf', preferred);
      assert.deepEqual(await Promise.all([choose(), choose()]), [preferred, preferred]);
      assert.equal(await fresh.holdsQuality(preferred, full), true);
      assert.deepEqual(trials.splice(0), [[preferred, true]]);
      assert.equal(await select('h264', undefined, preferred), preferred);
      assert.deepEqual(trials.splice(0), [[preferred, false]]);
    }
    const choose = () => select('h264', full, 'h264_amf');
    assert.deepEqual(await Promise.all([choose(), choose()]), ['h264_amf', 'h264_amf']);
    assert.equal(await fresh.holdsQuality('h264_amf', full), true);
    assert.deepEqual(trials.splice(0), [['h264_amf', true]]);
    assert.equal(await select('h264', undefined, 'h264_amf'), 'h264_amf');
    assert.deepEqual(trials.splice(0), [['h264_amf', false]]);
    assert.equal(await select('hevc', small, 'hevc_amf'), 'hevc_amf');
    assert.equal(await fresh.holdsQuality('hevc_amf', small), false);
    assert.deepEqual(trials.splice(0), [['hevc_amf', true], ['hevc_amf', false]]);
    fresh.broken('h264_amf');
    assert.equal(await choose(), null);
    assert.equal(await select('h264', full, 'h264_amf', 'h264_mf'), 'h264_mf');
    assert.deepEqual(trials, [['h264_mf', false]]);
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Windows probes unusual delivery sizes even after a successful proxy and keeps the two modes separate', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const calls = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const codec = args[args.indexOf('-c:v') + 1];
    const size = args[args.indexOf('-i') + 1].split(/=|:/)[2];
    const quality = args.includes('-cq') || args.includes('-qvbr_quality_level');
    calls.push([codec, size, quality]);
    if (size === '7680x4320') assert.equal(args[args.indexOf('-frames:v') + 1], '1');
    const refused = codec === 'h264_nvenc' && (size === '7680x4320' || (size === '120x180' && quality));
    done(refused ? new Error('size rejected') : null);
  });
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const fresh = await import('./encoders.mjs?delivery-size');
    const huge = { w: 7680, h: 4320 }, small = { w: 120, h: 180 }, normal = { w: 3840, h: 2160 };
    const select = size => fresh.hardwareEncoder('h264', new Set(['h264_nvenc', 'h264_amf']), 'win32', size);
    assert.equal(await select(), 'h264_nvenc');
    assert.deepEqual(await Promise.all([select(huge), select(huge)]), ['h264_amf', 'h264_amf']);
    assert.equal(await select(huge), 'h264_amf');
    assert.deepEqual(calls.splice(0), [
      ['h264_nvenc', '640x360', false], ['h264_nvenc', '7680x4320', true],
      ['h264_nvenc', '7680x4320', false], ['h264_amf', '7680x4320', true],
    ]);
    assert.equal(await select(small), 'h264_nvenc');
    assert.equal(await fresh.holdsQuality('h264_nvenc', small), false);
    assert.equal(await select(normal), 'h264_nvenc');
    assert.equal(await fresh.holdsQuality('h264_nvenc', normal), true);
    assert.deepEqual(calls.splice(0), [
      ['h264_nvenc', '120x180', true], ['h264_nvenc', '120x180', false], ['h264_nvenc', '640x360', true],
    ]);
    fresh.broken('h264_amf', huge);
    assert.equal(await select(huge), null);
    assert.equal(await fresh.hardwareEncoder('h264', new Set(['h264_amf']), 'win32', normal), 'h264_amf');
    assert.equal(await fresh.hardwareEncoder('hevc', new Set(['hevc_nvenc']), 'win32', huge), 'hevc_nvenc');
    assert.deepEqual(calls, [['h264_amf', '640x360', true], ['hevc_nvenc', '7680x4320', true]]);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Windows skips missing drivers, but retries ambiguous quality failures at a bitrate', async (t) => {
  const trials = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const encoder = args[args.indexOf('-c:v') + 1];
    const quality = args.includes('-cq') || args.includes('-global_quality') || args.includes('-qvbr_quality_level');
    trials.push([encoder, quality]);
    const message = {
      h264_nvenc: 'Cannot load nvcuda.dll',
      h264_qsv: 'Error creating a MFX session: -9.',
      hevc_nvenc: quality && 'Could not initialize encoder',
    }[encoder];
    done(message ? new Error('ffmpeg failed') : null, '', message || '');
  });
  syncBuiltinESMExports();
  try {
    const fresh = await import('./encoders.mjs?missing-device');
    const h264 = new Set(['h264_nvenc', 'h264_qsv', 'h264_amf']);
    const full = { w: 1920, h: 1080 };
    assert.equal(await fresh.hardwareEncoder('h264', h264, 'win32', full), 'h264_amf');
    assert.deepEqual(trials.splice(0), [['h264_nvenc', true], ['h264_qsv', true], ['h264_amf', true]]);
    assert.equal(await fresh.hardwareEncoder('h264', h264, 'win32'), 'h264_amf');
    assert.deepEqual(trials.splice(0), [['h264_amf', false]]);
    assert.equal(await fresh.hardwareEncoder('hevc', new Set(['hevc_nvenc', 'hevc_amf']), 'win32', full), 'hevc_nvenc');
    assert.equal(await fresh.holdsQuality('hevc_nvenc'), false);
    assert.deepEqual(trials, [['hevc_nvenc', true], ['hevc_nvenc', false]]);
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Linux prefers NVENC to Quick Sync for H.264, HEVC and AV1', async t => {
  const trials = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    trials.push(args[args.indexOf('-c:v') + 1]);
    done(null);
  });
  syncBuiltinESMExports();
  try {
    const fresh = await import('./encoders.mjs?linux-order');
    for (const codec of ['h264', 'hevc', 'av1']) {
      const nvenc = `${codec}_nvenc`, qsv = `${codec}_qsv`;
      assert.equal(await fresh.hardwareEncoder(codec, new Set([qsv, nvenc]), 'linux'), nvenc);
      assert.equal(await fresh.hardwareEncoder(codec, new Set([qsv]), 'linux'), qsv);
      assert.deepEqual(trials.splice(0), [nvenc, qsv]);
    }
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Linux skips missing drivers and retries unsupported QSV quality at a bitrate', async t => {
  const trials = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const encoder = args[args.indexOf('-c:v') + 1];
    const quality = args.includes('-cq') || args.includes('-global_quality');
    trials.push([encoder, quality]);
    const message = {
      h264_nvenc: 'Cannot load libcuda.so.1',
      h264_qsv: quality && 'Unsupported rate control mode',
      hevc_nvenc: 'Cannot load libnvidia-encode.so.1',
      hevc_qsv: 'Error creating a MFX session: -9.',
      av1_qsv: 'No VA display found for device.',
    }[encoder];
    done(message ? new Error('ffmpeg failed') : null, '', message || '');
  });
  syncBuiltinESMExports();
  try {
    const fresh = await import('./encoders.mjs?linux-drivers');
    const size = { w: 1080, h: 1920 };
    const select = codec => fresh.hardwareEncoder(codec, new Set([`${codec}_nvenc`, `${codec}_qsv`]), 'linux', size);
    assert.equal(await select('h264'), 'h264_qsv');
    assert.equal(await fresh.holdsQuality('h264_qsv', size), false);
    assert.deepEqual(trials.splice(0), [['h264_nvenc', true], ['h264_qsv', true], ['h264_qsv', false]]);
    assert.equal(await select('hevc'), null);
    assert.deepEqual(trials.splice(0), [['hevc_nvenc', true], ['hevc_qsv', true]]);
    assert.equal(await fresh.hardwareEncoder('av1', new Set(['av1_qsv']), 'linux', size), null);
    assert.equal(await fresh.hardwareEncoder('av1', new Set(['av1_qsv']), 'linux'), null);
    assert.deepEqual(trials, [['av1_qsv', true]]);
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Linux probes unusual QSV dimensions separately and shares a successful quality trial', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const trials = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const size = args[args.indexOf('-i') + 1];
    const quality = args.includes('-global_quality');
    trials.push([size, quality]);
    done(size.includes('7680x4320') ? new Error('size rejected') : null);
  });
  try {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    syncBuiltinESMExports();
    const fresh = await import('./encoders.mjs?linux-size');
    const select = size => fresh.hardwareEncoder('h264', new Set(['h264_qsv']), 'linux', size);
    assert.equal(await select(), 'h264_qsv');
    assert.equal(await select({ w: 7680, h: 4320 }), null);
    const narrow = { w: 120, h: 180 };
    assert.deepEqual(await Promise.all([select(narrow), select(narrow)]), ['h264_qsv', 'h264_qsv']);
    assert.equal(await fresh.holdsQuality('h264_qsv', narrow), true);
    assert.equal(await select(), 'h264_qsv');
    assert.deepEqual(trials, [
      ['testsrc2=size=640x360:rate=30', false],
      ['testsrc2=size=7680x4320:rate=30', true],
      ['testsrc2=size=7680x4320:rate=30', false],
      ['testsrc2=size=120x180:rate=30', true],
    ]);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('NVENC trials share the render session limit and a temporary failure leaves the GPU available next time', async (t) => {
  const busy = 'OpenEncodeSessionEx failed: out of memory (10)';
  assert.ok(nvencBusy('h264_nvenc', new Error(busy)));
  assert.ok(nvencBusy('hevc_nvenc', 'maximum number of concurrent sessions'));
  assert.ok(!nvencBusy('h264_amf', busy));
  assert.ok(!nvencBusy(null, busy));
  assert.ok(!nvencBusy('hevc_nvenc', 'Error initializing encoder'));
  const trials = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const name = args[args.indexOf('-c:v') + 1];
    trials.push(name);
    const failed = name.endsWith('_nvenc') && trials.length === 1;
    done(failed ? new Error(busy) : null, '', failed ? busy : '');
  });
  syncBuiltinESMExports();
  try {
    for (const size of [undefined, { w: 1280, h: 720 }]) {
      const fresh = await import(`./encoders.mjs?busy-${!!size}`);
      const slots = await Promise.all(Array.from({ length: fresh.NVENC_LIMIT }, () => fresh.acquireNvencSlot('hevc_nvenc')));
      const select = () => fresh.hardwareEncoder('h264', new Set(['h264_nvenc', 'h264_amf']), 'win32', size);
      const chosen = Promise.all([select(), select()]);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(trials, []);
      for (const release of slots) release();
      assert.deepEqual(await chosen, ['h264_amf', 'h264_amf']);
      assert.equal(await select(), 'h264_nvenc');
      assert.deepEqual(trials.splice(0), ['h264_nvenc', 'h264_amf', 'h264_nvenc']);

      const noSecondChip = await import(`./encoders.mjs?busy-mf-${!!size}`);
      const retry = () => noSecondChip.hardwareEncoder('h264', new Set(['h264_nvenc', 'h264_mf']), 'win32', size);
      assert.equal(await retry(), null, 'Media Foundation might pick the same busy adapter');
      assert.equal(await retry(), 'h264_nvenc');
      assert.deepEqual(trials.splice(0), ['h264_nvenc', 'h264_nvenc']);
    }
  } finally {
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Windows copies keep D3D11 decoding on NVENC exhaustion and use another chip or the CPU just for this clip', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const decode = ['-hwaccel', 'd3d11va'];
  const nv = [...decode, '-init_hw_device', 'cuda=dedicated'];
  const busy = new Error('ffmpeg: OpenEncodeSessionEx failed: out of memory (10)');
  const trials = [];
  let qsvAvailable = false;
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    if (args.includes('-hwaccels')) return done(null, 'Hardware acceleration methods:\nd3d11va\n');
    if (args.includes('-encoders')) return done(null, ' V..... h264_nvenc\n V..... h264_qsv\n V..... h264_amf\n V..... h264_mf\n');
    if (args.includes('libx264')) return done(null, Buffer.from('H.264'));
    const name = args[args.indexOf('-c:v') + 1];
    trials.push(name);
    done(!qsvAvailable && name === 'h264_qsv' ? new Error('Error creating a MFX session: -9') : null);
  });
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: new EventEmitter() });
    proc.stdin.end = () => { proc.stdout.emit('data', 'MD5=abc'); proc.emit('close', 0); };
    return proc;
  });
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const fresh = await import('./encoders.mjs?copy-busy');
    const calls = [];
    const copy = async (result, signal) => fresh.onTheChip('h264_nvenc', async (encoder, decoding) => {
      calls.push([encoder, decoding]);
      return result(encoder, decoding);
    }, signal);
    assert.equal(await copy(e => { if (e === 'h264_nvenc') throw busy; return e; }), 'h264_amf');
    assert.deepEqual(calls.splice(0), [['h264_nvenc', nv], ['h264_amf', decode]]);
    assert.deepEqual(trials.splice(0), ['h264_qsv', 'h264_amf']);
    assert.equal(await copy(e => { if (e) throw busy; return 'cpu'; }), 'cpu');
    assert.deepEqual(calls.splice(0), [['h264_nvenc', nv], ['h264_amf', decode], [null, []]]);
    assert.equal(await copy((e, d) => { if (d.length) throw new Error('init_hw_device failed'); return e; }), 'h264_nvenc');
    assert.deepEqual(calls.splice(0), [['h264_nvenc', nv], ['h264_nvenc', []]]);
    assert.deepEqual(await fresh.hardwareDecoding(), decode);
    const stop = new AbortController();
    await assert.rejects(copy(() => { stop.abort(); throw busy; }, stop.signal), e => e === busy);
    assert.deepEqual(calls.splice(0), [['h264_nvenc', nv]]);
    assert.deepEqual(trials, []);
    assert.equal(await fresh.hardwareEncoder('h264', await fresh.encoders()), 'h264_nvenc');
    assert.deepEqual(trials, ['h264_nvenc'], 'the next copy can use NVENC');
    qsvAvailable = true;
    const multiple = await import('./encoders.mjs?copy-more-adapters');
    const result = await multiple.onTheChip('h264_nvenc', async (name, decoding) => {
      calls.push([name, decoding]);
      if (name === 'h264_nvenc') throw busy;
      if (name === 'h264_qsv') throw new Error('unsupported dimensions');
      return name;
    });
    assert.equal(result, 'h264_amf');
    assert.deepEqual(calls, [['h264_nvenc', nv], ['h264_qsv', decode], ['h264_amf', decode]]);
    assert.deepEqual(trials, ['h264_nvenc', 'h264_qsv', 'h264_amf']);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    spawn.mock.restore();
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('an exiting Windows process stops unfinished encoder discovery and driver trials by child handle', async (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const children = [];
  const killed = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, options, done) => {
    assert.ok(options.windowsHide && options.timeout > 0);
    const child = new EventEmitter();
    child.pid = 101 + children.length;
    child.kill = signal => killed.push([child.pid, signal]);
    children.push(() => { done(new Error('stopped')); child.emit('close'); });
    return child;
  });
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const fresh = await import('./encoders.mjs?encoder-exit');
    const before = process.listeners('exit');
    const pending = Promise.all([fresh.encoders(), fresh.holdsQuality('h264_nvenc')]);
    await new Promise(resolve => setImmediate(resolve));
    const cleanup = process.listeners('exit').filter(handler => !before.includes(handler));
    for (const stop of cleanup) stop();
    assert.deepEqual(killed, [[101, 'SIGKILL'], [102, 'SIGKILL']]);
    for (const finish of children) finish();
    assert.deepEqual(await pending, [new Set(), false]);
    assert.ok(process.listeners('exit').every(handler => !cleanup.includes(handler)));
  } finally {
    Object.defineProperty(process, 'platform', platform);
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a chip\'s delivery: at its bitrate, or held to a quality with a bitrate\'s options for a file past two and a half times it', () => {
  const more = ['-colorspace', 'bt709'];
  const byRate = chipDelivery('h264_nvenc', 8e6, { gop: 60 }, more);
  assert.deepEqual(byRate, { video: [...hardwareOptions('h264_nvenc', 8e6, { gop: 60 }), ...more] });
  const held = chipDelivery('h264_nvenc', 8e6, { gop: 60, quality: 'high' }, more);
  assert.deepEqual(held.video, [...hardwareOptions('h264_nvenc', 8e6, { gop: 60, quality: 'high' }), ...more]);
  assert.deepEqual(held.ceiling, { bits: 20e6, video: [...hardwareOptions('h264_nvenc', 12e6, { gop: 60 }), ...more] });
});

test('held to a quality, a title card comes to a fraction of its bitrate\'s file', ffmpeg, async (t) => {
  const encoder = await hardwareEncoder('h264', await encoders());
  if (!encoder || !await holdsQuality(encoder)) return t.skip('no chip encoder here that holds a quality');
  const dir = mkdtempSync(join(tmpdir(), 'of-chip-quality-'));
  try {
    /* a title card: two seconds of a plain ground and a bar of white, with the faint flicker a screen recording has.
       At a bitrate every frame is given its share to spend on it */
    const card = ['-f', 'lavfi', '-i', 'color=c=0x202830:size=1280x720:rate=30,drawbox=x=200:y=300:w=880:h=120:color=white:t=fill,noise=alls=2:allf=t', '-t', '2', '-vf', 'format=yuv420p'];
    const bits = 1280 * 720 * 30 * 0.165;
    const size = (/** @type {string} */ name, /** @type {string[]} */ options) => {
      const file = join(dir, name);
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...card, ...options, file]);
      return statSync(file).size;
    };
    const byRate = size('rate.mp4', hardwareOptions(encoder, bits, { gop: 60 }));
    const byQuality = size('quality.mp4', hardwareOptions(encoder, bits, { gop: 60, quality: 'high' }));
    assert.ok(byQuality < byRate / 2, `${byQuality} bytes held to a quality, ${byRate} at the bitrate`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ProRes: 4444 keeps its alpha and 422 HQ its ten bits, on the Mac\'s ProRes engine or with ffmpeg\'s own encoder', () => {
  assert.deepEqual(proresOptions('prores_videotoolbox', true), { video: ['-c:v', 'prores_videotoolbox', '-profile:v', '4444'], pix: 'format=bgra' });
  assert.deepEqual(proresOptions('prores_videotoolbox', false), { video: ['-c:v', 'prores_videotoolbox', '-profile:v', 'hq'], pix: 'format=p210le' });
  assert.deepEqual(proresOptions('prores_ks', true), { video: ['-c:v', 'prores_ks', '-profile:v', '4444', '-vendor', 'apl0'], pix: 'format=yuva444p10le' });
  assert.deepEqual(proresOptions('prores_ks', false), { video: ['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0'], pix: 'format=yuv422p10le' });
});

test('a hardware encoder is used only when this ffmpeg has it and it works', ffmpeg, async () => {
  assert.equal(await hardwareEncoder('h264', new Set(['libx264']), 'win32'), null, 'none built in');
  assert.equal(await hardwareEncoder('h264', new Set(['h264_nvenc']), 'darwin'), null, 'not one of this platform\'s');
  assert.equal(await hardwareEncoder('prores', new Set(['prores_videotoolbox']), 'win32'), null, 'ProRes on the chip is the Mac\'s');
  const have = await encoders();
  if (process.platform === 'darwin' && have.has('h264_videotoolbox')) {
    assert.equal(await hardwareEncoder('h264', have), 'h264_videotoolbox');
    assert.equal(await hardwareEncoder('hevc', have), have.has('hevc_videotoolbox') ? 'hevc_videotoolbox' : null);
  }
});

test('each system\'s decoders, in the order tried: the Mac\'s media engine; NVIDIA\'s CUDA then Direct3D 11 on Windows; VA-API through a render node, then NVIDIA\'s', () => {
  assert.deepEqual(decoderCandidates('darwin'), [['-hwaccel', 'videotoolbox']]);
  assert.deepEqual(decoderCandidates('win32'), [['-hwaccel', 'cuda'], ['-hwaccel', 'd3d11va']]);
  assert.deepEqual(decoderCandidates('linux', ['/dev/dri/renderD128', '/dev/dri/renderD129']), [['-hwaccel', 'vaapi', '-hwaccel_device', '/dev/dri/renderD128'], ['-hwaccel', 'cuda']]);
  assert.deepEqual(decoderCandidates('linux', []), [['-hwaccel', 'cuda']], 'no render node: no VA-API');
  assert.deepEqual(decoderCandidates('freebsd'), []);
});

test('Windows overlaps the reference decode with one device and still checks its pixels in preference order', async (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const sample = Buffer.from('H.264');
  const calls = [], decoders = new Map();
  let devices = ['cuda', 'd3d11va'];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    if (args.includes('-hwaccels')) done(null, ['Hardware acceleration methods:', ...devices].join('\n'));
    else { calls.push('sample'); done(null, sample); }
  });
  const spawn = t.mock.method(childProcess, 'spawn', (file, args) => {
    const proc = new EventEmitter();
    if (file === 'taskkill') { calls.push(args); return proc; }
    const name = args.includes('-hwaccel') ? args[args.indexOf('-hwaccel') + 1] : 'cpu';
    calls.push(name);
    proc.pid = name === 'cpu' ? 101 : 102;
    proc.kill = signal => calls.push([name, signal]);
    proc.stdout = new EventEmitter();
    proc.stdin = new EventEmitter();
    proc.stdin.end = data => assert.equal(data, sample);
    decoders.set(name, hash => {
      proc.stdout.emit('data', 'MD5=' + hash);
      proc.emit('close', hash ? 0 : 1);
    });
    return proc;
  });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const start = async name => {
    calls.length = 0;
    decoders.clear();
    const fresh = await import(`./encoders.mjs?decode-${name}`);
    const result = fresh.hardwareDecoding();
    assert.equal(fresh.hardwareDecoding(), result, 'concurrent callers share a single trial');
    await tick();
    return { result };
  };
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const match = await start('match');
    assert.deepEqual(calls, ['sample', 'cpu', 'cuda']);
    decoders.get('cuda')('abc');
    decoders.get('cpu')('abc');
    assert.deepEqual(await match.result, ['-hwaccel', 'cuda']);
    assert.deepEqual(calls, ['sample', 'cpu', 'cuda']);

    const fallback = await start('fallback');
    decoders.get('cpu')('abc');
    await tick();
    assert.ok(!decoders.has('d3d11va'));
    decoders.get('cuda')('bad');
    await tick();
    decoders.get('d3d11va')('abc');
    assert.deepEqual(await fallback.result, ['-hwaccel', 'd3d11va']);

    const failed = await start('failed');
    decoders.get('cpu')(null);
    assert.deepEqual(await failed.result, []);
    assert.deepEqual(calls, ['sample', 'cpu', 'cuda', ['/pid', '102', '/T', '/F']]);
    decoders.get('cuda')(null);

    const before = process.listeners('exit');
    const interrupted = await start('interrupted');
    const cleanup = process.listeners('exit').filter(handler => !before.includes(handler));
    assert.equal(cleanup.length, 2);
    // Invoke only this trial's cleanup, never the test runner's own exit listeners.
    for (const stop of cleanup) stop();
    assert.deepEqual(calls.slice(-2), [['cpu', 'SIGKILL'], ['cuda', 'SIGKILL']]);
    decoders.get('cuda')(null);
    decoders.get('cpu')(null);
    assert.deepEqual(await interrupted.result, []);
    assert.ok(process.listeners('exit').every(handler => !cleanup.includes(handler)));

    devices = [];
    assert.deepEqual(await (await start('none')).result, []);
    assert.deepEqual(calls, [], 'without a candidate no sample or decoder starts');
  } finally {
    Object.defineProperty(process, 'platform', platform);
    spawn.mock.restore();
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Windows secondary decode proves the adapter and its downloaded pixels, and shares cancellable work', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const sample = Buffer.from('H.264');
  const pending = [];
  const exec = t.mock.method(childProcess, 'execFile', (_file, args, options, done) => {
    if (args.includes('-hwaccels')) return done(null, 'Hardware acceleration methods:\ncuda\nd3d11va\n');
    if (args.includes('libx264')) return done(null, sample);
    assert.equal(args[args.indexOf('-hwaccel_output_format') + 1], 'd3d11');
    assert.equal(args[args.indexOf('-vf') + 1], 'hwdownload,format=nv12');
    assert.ok(options.windowsHide && options.timeout <= 1500);
    const id = args[args.indexOf('-hwaccel_device') + 1];
    options.signal.addEventListener('abort', () => done(new Error('aborted')), { once: true });
    const stdin = new EventEmitter();
    stdin.end = data => {
      assert.equal(data, sample);
      pending.push({ id, signal: options.signal, reply: (vendor, hash = 'abc', selected = id) =>
        done(null, 'MD5=' + hash, 'Selecting d3d11va adapter ' + selected + '\nUsing device ' + vendor + ':aaaa (adapter).') });
    };
    return { stdin };
  });
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: new EventEmitter() });
    proc.stdin.end = () => { proc.stdout.emit('data', 'MD5=abc'); proc.emit('close', 0); };
    return proc;
  });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const fresh = await import('./encoders.mjs?alternate');
    const stop = new AbortController();
    const cancelled = fresh.windowsAlternateDecoding(stop.signal);
    await tick();
    stop.abort();
    assert.deepEqual(await cancelled, []);
    assert.ok(pending.shift().signal.aborted);
    const one = new AbortController();
    const interrupted = fresh.windowsAlternateDecoding(one.signal);
    const shared = fresh.windowsAlternateDecoding();
    await tick();
    one.abort();
    assert.deepEqual(await interrupted, []);
    assert.ok(!pending[0].signal.aborted);
    assert.equal(pending[0].id, '0');
    pending.shift().reply('10de'); // same NVIDIA card
    await tick();
    pending.shift().reply('1002', 'def'); // wrong pixels
    await tick();
    pending.shift().reply('8086');
    const expected = ['-hwaccel', 'd3d11va', '-hwaccel_device', '2'];
    assert.deepEqual(await shared, expected);
    assert.deepEqual(await fresh.windowsAlternateDecoding(), expected);
    assert.deepEqual(await fresh.hardwareDecoding(), ['-hwaccel', 'cuda']);
    assert.deepEqual(pending, []);
    const second = await import('./encoders.mjs?alternate-unknown');
    const rejected = second.windowsAlternateDecoding();
    await tick();
    pending.shift().reply('1414');
    await tick();
    pending.shift().reply('1002', 'abc', '0'); // driver reused another device
    await tick();
    pending.shift().reply('????');
    assert.deepEqual(await rejected, []);
    assert.deepEqual(await second.windowsAlternateDecoding(), []);
    assert.deepEqual(pending, []);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    spawn.mock.restore();
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('the chip\'s decoding is one that decodes here, or none; footage decodes either way', ffmpeg, async () => {
  const decoding = await hardwareDecoding();
  assert.ok(decoding.length === 0 || decoderCandidates().some((c) => c.join(' ') === decoding.join(' ')), decoding.join(' '));
  const dir = mkdtempSync(join(tmpdir(), 'of-decoding-'));
  try {
    const src = join(dir, 'in.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src]);
    const frames = execFileSync('ffmpeg', ['-v', 'error', ...decoding, '-i', src, '-vf', 'scale=160:90', '-f', 'framecrc', '-']).toString().split('\n').filter((l) => /^0,/.test(l));
    assert.equal(frames.length, 15);
    if (await cudaScale()) {
      const out = join(dir, 'cuda-zero-copy.mp4');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda', '-i', src, '-vf', 'scale_cuda=160:90:format=nv12', '-c:v', 'h264_nvenc', out]);
      assert.ok(statSync(out).size > 0, 'zero-copy CUDA decode -> scale_cuda -> h264_nvenc writes a non-empty MP4');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a conversion that fails on the chip is made again without what failed', ffmpeg, async () => {
  const chip = await hardwareDecoding();
  /** @param {string | null} encoder @param {string[]} failing the tries that throw, as `encoder+decoding` */
  const run = async (encoder, failing) => {
    const seen = [];
    const result = await onTheChip(encoder, async (e, d) => {
      seen.push(`${e ?? 'cpu'}+${d.length ? 'chip' : 'cpu'}`);
      if (failing.includes(seen.at(-1))) throw new Error(`ffmpeg: ${seen.at(-1)} failed`);
      return seen.at(-1);
    });
    return { result, seen };
  };
  assert.deepEqual(await run('fake_encoder', []), { result: `fake_encoder+${chip.length ? 'chip' : 'cpu'}`, seen: [`fake_encoder+${chip.length ? 'chip' : 'cpu'}`] });
  /* the encoder fails with either decoding: the processor's encoder */
  const encoderFails = await run('fake_encoder', ['fake_encoder+chip', 'fake_encoder+cpu']);
  assert.deepEqual(encoderFails.seen, [...(chip.length ? ['fake_encoder+chip'] : []), 'fake_encoder+cpu', 'cpu+cpu']);
  assert.equal(encoderFails.result, 'cpu+cpu');
  await assert.rejects(run(null, ['cpu+chip', 'cpu+cpu']), /ffmpeg: cpu\+cpu failed/, 'what fails on the processor too is the source\'s');
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(onTheChip('fake_encoder', async () => { throw new Error('ffmpeg: cancelled'); }, stopped.signal), /cancelled/);
  if (chip.length) {
    for (const message of ["No such filter: 'transpose_cuda'", "Unrecognized option 'display_rotation:v:0'"]) {
      await onTheChip('fake_encoder', async (_, options) => {
        if (options.length) throw new Error(message);
      });
      assert.deepEqual(await hardwareDecoding(), chip, 'missing orientation support is local to the rotated source');
    }
    /* a narrow per-file chroma/profile error falls back to CPU for that file without disabling GPU decoding globally */
    const unsupported = await onTheChip('fake_encoder', async (e, d) => {
      if (d.length) throw new Error('ffmpeg: [h264] Chroma format 4:2:2 is not supported by hardware decoder');
      return `${e}+cpu`;
    });
    assert.equal(unsupported, 'fake_encoder+cpu');
    assert.deepEqual(await hardwareDecoding(), chip, 'hardware decoding stays enabled after a specific chroma-format error');
    /* software-decoded footage (e.g. ProRes) fed into scale_cuda fails filtergraph format negotiation without disabling GPU decoding globally */
    const proresZeroCopy = await onTheChip('fake_encoder', async (e, d) => {
      if (d.length) throw new Error("Impossible to convert between the formats supported by the filter 'graph -1 input from stream 0:0' and the filter 'auto_scale_0'");
      return `${e}+cpu`;
    });
    assert.equal(proresZeroCopy, 'fake_encoder+cpu');
    assert.deepEqual(await hardwareDecoding(), chip, 'hardware decoding stays enabled after zero-copy filtergraph format mismatch');
    /* a generic driver error (even containing the word "unsupported") still disables hardware decoding for this launch */
    const brokenDriver = await onTheChip('fake_encoder', async (e, d) => {
      if (d.length) throw new Error('ffmpeg: CUDA device unsupported / Device creation failed');
      return `${e}+cpu`;
    });
    assert.equal(brokenDriver, 'fake_encoder+cpu');
    assert.deepEqual(await hardwareDecoding(), [], 'genuinely broken decoder is still disabled');
  }
});

test('a copy keeps its source\'s color tags, by their H.273 codes', () => {
  assert.deepEqual(h264ColorTags({ color_primaries: 'bt709', color_transfer: 'iec61966-2-1', color_space: 'bt709', color_range: 'tv' }),
    ['-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1:video_full_range_flag=0']);
  assert.deepEqual(h264ColorTags({ color_primaries: 'bt2020', color_transfer: 'arib-std-b67', color_space: 'bt2020nc', color_range: 'pc' }),
    ['-bsf:v', 'h264_metadata=colour_primaries=9:transfer_characteristics=18:matrix_coefficients=9:video_full_range_flag=1']);
  assert.deepEqual(h264ColorTags({ color_primaries: 'unknown', color_transfer: 'unknown', color_space: 'unknown', color_range: 'unknown' }), []);
  assert.deepEqual(h264ColorTags({}), []);
  assert.deepEqual(h264ColorTags({ color_transfer: 'constructor' }), [], 'only the names ffprobe gives');
});

test('on a Mac with a ProRes engine, ProRes keeps half alpha; the chip\'s H.264 keeps an sRGB transfer when told it', ffmpeg, async (t) => {
  const have = await encoders();
  if (process.platform !== 'darwin' || !have.has('h264_videotoolbox')) { t.skip('no VideoToolbox here'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'of-encoders-'));
  try {
    const prores = await hardwareEncoder('prores', have);
    if (prores) {
      const { video, pix } = proresOptions(prores, true);
      const mov = join(dir, 'half.mov');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red@0.5:s=320x180:r=30:d=0.2,format=rgba', '-vf', pix, ...video, mov]);
      const alpha = execFileSync('ffmpeg', ['-v', 'error', '-i', mov, '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-']).filter((_, i) => i % 4 === 3);
      assert.ok(alpha.every((a) => Math.abs(a - 128) <= 2), `alpha ${alpha[0]}`);
    }
    const src = join(dir, 'srgb.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1', src]);
    const tags = await colorTagsOf(src);
    assert.equal(tags.color_transfer, 'iec61966-2-1');
    const copy = join(dir, 'copy.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...(await hardwareDecoding()), '-i', src, '-pix_fmt', 'nv12',
      ...hardwareOptions('h264_videotoolbox', 4e6, { gop: 8 }), ...h264ColorTags(tags), copy]);
    assert.equal((await colorTagsOf(copy)).color_transfer, 'iec61966-2-1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('withNvencSlot caps concurrent NVENC encodes process-wide, skips non-NVENC, and honors abort while queued', async () => {
  let active = 0, peak = 0;
  const run = (/** @type {string | string[]} */ enc) => withNvencSlot(enc, async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 25));
    active--;
    return 'ok';
  }, undefined, 2);
  await Promise.all([run('hevc_nvenc'), run(['-c:v', 'h264_nvenc']), run('hevc_nvenc'), run('h264_nvenc')]);
  assert.equal(peak, 2, 'at most 2 concurrent NVENC slots');
  assert.equal(active, 0);
  /* non-NVENC encoders are never gated */
  peak = 0;
  await Promise.all([run('libx264'), run('h264_videotoolbox'), run('h264_qsv'), run('h264_amf')]);
  assert.equal(peak, 4);
  /* a waiter aborted while queued rejects immediately and does not leak a slot */
  const stop = new AbortController();
  const hold = withNvencSlot('h264_nvenc', () => new Promise((r) => setTimeout(r, 40)), undefined, 1);
  const queued = withNvencSlot('h264_nvenc', async () => 'never', stop.signal, 1);
  stop.abort();
  await assert.rejects(queued, /cancelled/);
  await hold;
});

test('released NVENC sessions pass to the next waiter before new arrivals, including cancellation during handoff', async () => {
  const first = await acquireNvencSlot('h264_nvenc', undefined, 1);
  const next = acquireNvencSlot('hevc_nvenc', undefined, 1);
  first();
  let started = false;
  const last = acquireNvencSlot('h264_nvenc', undefined, 1).then(release => { started = true; return release; });
  const second = await next;
  assert.equal(started, false);
  second();
  second();
  const release = await last;
  const stop = new AbortController();
  const cancelled = withNvencSlot('h264_nvenc', async () => assert.fail('started a cancelled job'), stop.signal, 1);
  const waiting = withNvencSlot('h264_nvenc', async () => 'ok', undefined, 1);
  release();
  stop.abort();
  await assert.rejects(cancelled, /cancelled/);
  assert.equal(await waiting, 'ok');
});

test('NVENC acquires both outputs atomically and a cancelled first waiter lets the next one use spare capacity', async () => {
  const pair = ['-map', '[quality]', '-c:v', 'h264_nvenc', 'q.mp4', '-map', '[rate]', '-c:v', 'h264_nvenc', 'r.mp4'];
  const mixed = ['-c:v', 'libx264', 'a.mp4', '-c:v', 'hevc_nvenc', 'b.mp4'];
  await assert.rejects(acquireNvencSlot(pair, undefined, 1), /session limit/);
  const first = await acquireNvencSlot(mixed, undefined, 2);
  const stop = new AbortController();
  const starts = [];
  const second = withNvencSlot(pair, async () => starts.push('pair'), stop.signal, 2);
  const third = withNvencSlot('h264_nvenc', async () => starts.push('single'), undefined, 2);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(starts, [], 'a single output cannot overtake the queued pair');
  stop.abort();
  await assert.rejects(second, /cancelled/);
  await third;
  assert.deepEqual(starts, ['single']);
  first();

  let active = 0, peak = 0;
  await Promise.all(Array.from({ length: 8 }, (_, i) => withNvencSlot(i === 7 ? mixed : pair, async () => {
    const sessions = i === 7 ? 1 : 2;
    active += sessions;
    peak = Math.max(peak, active);
    assert.ok(active <= 5);
    await new Promise(resolve => setImmediate(resolve));
    active -= sessions;
  }, undefined, 5)));
  assert.equal(peak, 5);
  assert.equal(active, 0);
});

test('Mac legacy MPEG-2 proxy preparation converts only complete standard-definition SDR declarations', () => {
  const input = { codec_name: 'mpeg2video', color_primaries: 'bt470bg', color_space: 'smpte170m', color_transfer: 'bt709', color_range: 'tv' };
  const selected = legacyMpegColor('camera.MPG', input);
  if (process.platform === 'darwin') {
    assert.equal(selected.tags.color_primaries, 'bt709');
    assert.ok(selected.filter.startsWith('colorspace='));
    assert.ok(legacyMpegColor('camera.m2t', { ...input, color_transfer: 'smpte170m', color_primaries: 'smpte170m' }));
  } else assert.equal(selected, null);
  for (const [key, value] of [['codec_name','h264'], ['color_primaries','unknown'], ['color_space','bt709'],
    ['color_transfer','arib-std-b67'], ['color_transfer','smpte2084'], ['color_range','pc']]) {
    assert.equal(legacyMpegColor('camera.mpg', { ...input, [key]: value }), null);
  }
  assert.equal(legacyMpegColor('unrelated.mkv', input), null);
});

test('Windows full-range MJPEG conversion is restricted to AVI with a known matrix and no HDR or gamut change', () => {
  const jpeg = { codec_name: 'mjpeg', color_range: 'pc', color_space: 'bt470bg' };
  const win = process.platform === 'win32';
  assert.equal(playbackColorTarget('clip.AVI'), win);
  assert.equal(Boolean(playbackColorKey('clip.avi')), win);
  assert.equal(playbackColorKey('clip.mov'), '');
  assert.equal(playbackColorKey('clip.mpg'), process.platform === 'darwin' ? ' 601 gamut 1' : '');
  assert.equal(playbackColor('clip.avi', jpeg)?.tags.color_range, win ? 'tv' : undefined);
  assert.equal(playbackColor('clip.mov', jpeg), null);
  for (const other of [{ codec_name: 'h264' }, { color_space: 'bt709' }, { color_range: 'tv' },
    { color_primaries: 'bt2020' }, { color_transfer: 'smpte2084' }, { color_transfer: 'arib-std-b67' }]) {
    assert.equal(playbackColor('clip.avi', { ...jpeg, ...other }), null);
  }
});

test('Windows target bitrate preserves peak, buffer and GOP for each supported hardware encoder', () => {
  for (const maker of ['nvenc', 'amf', 'qsv']) {
    for (const codec of ['h264', 'hevc']) {
      const opts = hardwareOptions(`${codec}_${maker}`, 3e6, { gop: 59.94, maxrate: 4e6 });
      for (const [flag, value] of [['-b:v', '3000k'], ['-maxrate', '4000k'], ['-bufsize', '3000k'], ['-g', '60']]) {
        assert.equal(opts[opts.indexOf(flag) + 1], value);
      }
      assert.equal(opts.includes('hvc1'), codec === 'hevc');
    }
    const av1 = hardwareOptions(`av1_${maker}`, 4e6, { quality: 'high' });
    assert.ok(av1.includes('22'));
    assert.ok(!av1.includes('hvc1'));
  }
});
