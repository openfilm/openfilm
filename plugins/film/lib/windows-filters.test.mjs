import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { prepareWindowsFilters, windowsTurnFilter } from './windows-filters.mjs';

test('Windows quarter turns retain planar ten-bit data and use the requested fit before color conversion', () => {
  for (const direction of ['clock', 'cclock']) {
    const download = 'hwdownload,format=p010le,format=yuv420p10le';
    const fit = 'scale=1080:1920:flags=bilinear';
    assert.equal(windowsTurnFilter(direction, 1080, 1920), `${download},transpose=${direction},${fit}`);
    assert.equal(windowsTurnFilter(direction, 1080, 1920, 'turn'), `transpose_cuda=${direction},${download},${fit}`);
    assert.equal(windowsTurnFilter(direction, 1080, 1920, 'scale'), `transpose_cuda=${direction},scale_cuda=1080:1920:interp_algo=bilinear:use_filters=1:format=p016le,hwdownload,format=p016le,format=yuv420p10le`);
    assert.equal(windowsTurnFilter(direction, 1080, 1920, 'scale444'), `scale_cuda=1920:1080:interp_algo=bilinear:use_filters=1:format=yuv444p16le,transpose_cuda=${direction},hwdownload,format=yuv444p16le`);
    assert.equal(windowsTurnFilter(direction, 1079, 1920, 'scale'), windowsTurnFilter(direction, 1079, 1920, 'turn'));
    assert.equal(windowsTurnFilter(direction, 1079, 1920, 'scale444'), windowsTurnFilter(direction, 1079, 1920, 'turn'));
  }
});

// A mocked FFmpeg that still verifies the route and negotiated sample format.
function probes(t) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const calls = [];
  const command = t.mock.method(childProcess, 'execFile', (exe, args, opts, done) => {
    assert.equal(exe, 'ffmpeg');
    assert.ok(opts.windowsHide && opts.timeout > 0 && opts.timeout <= 8000);
    assert.ok(args.includes('yuv420p10le'));
    const graph = args[args.indexOf('-filter_complex') + 1];
    const scale = graph.includes('scale_cuda');
    if (scale) assert.ok(graph.includes('use_filters=1:format=p016le'));
    opts.signal.addEventListener('abort', () => done(new Error('cancelled')), { once: true });
    calls.push({ graph, scale, signal: opts.signal, done: log => done(log ? null : new Error('no such filter'), '', log),
      unsupported: () => done(new Error('unsupported'), '', 'Unsupported output format: yuv444p16le') });
  });
  Object.defineProperty(process, 'platform', { value: 'win32' });
  syncBuiltinESMExports();
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    command.mock.restore();
    syncBuiltinESMExports();
  });
  return calls;
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const log = ['clock', 'cclock'].map(dir => `[psnr@turn${dir} @ 1234] PSNR y:inf u:inf v:inf average:inf min:inf max:inf
[psnr@scale${dir} @ 1234] PSNR y:80.38 u:67.6 v:59.16 average:66.24 min:65.46 max:67.19`).join('\n');

test('a full-chroma CUDA fit requires both unchanged chroma planes for every orientation', async t => {
  const calls = probes(t);
  const full = ['clock', 'cclock'].map(dir => `[psnr@scale444${dir} @ 1234] PSNR y:79.43 u:inf v:inf average:84.2 min:83.91 max:84.51`).join('\n');
  for (const [variant, sample, expected] of [
    ['full', full, 'scale444'], ['u', full.replace('u:inf', 'u:98'), 'scale'],
    ['v', full.replace('v:inf', 'v:98'), 'scale'], ['y', full.replace('y:79.43', 'y:70'), 'scale'],
    ['missing', full.replace('scale444clock', 'other'), 'scale'],
  ]) {
    const { prepareWindowsFilters: prepare, rejectWindowsFilter: reject } = await import('./windows-filters.mjs?full-' + variant);
    const result = prepare();
    const call = calls.shift();
    assert.match(call.graph, /scale_cuda=368:204:.*?format=yuv444p16le,transpose_cuda=clock,hwdownload,format=yuv444p16le/);
    call.done(log + '\n' + sample);
    assert.equal(await result, expected);
    assert.equal(await prepare(undefined, ['cclock']), expected);
    assert.equal(await prepare(undefined, ['clock'], false), 'turn');
    reject(expected);
    assert.equal(await prepare(), 'turn');
    assert.deepEqual(calls, []);
  }
});

test('older CUDA builds can verify the P016 graph independently of 4:4:4', async t => {
  const calls = probes(t);
  const { prepareWindowsFilters: prepare } = await import('./windows-filters.mjs?no-full');
  const trial = prepare();
  calls.shift().unsupported();
  await tick();
  const plain = calls.shift();
  assert.doesNotMatch(plain.graph, /yuv444/);
  assert.match(plain.graph, /scale_cuda=.*format=p016le/);
  plain.done(log);
  assert.equal(await trial, 'scale');
});

test('Windows calibration is shared, a cancelled caller detaches, and runtime failures only demote', async t => {
  const calls = probes(t);
  const { prepareWindowsFilters: prepare, rejectWindowsFilter: reject } = await import('./windows-filters.mjs?shared');
  const stop = new AbortController();
  const first = prepare(stop.signal), second = prepare();
  stop.abort();
  assert.equal(await first, null);
  assert.equal(calls.length, 1);
  assert.match(calls[0].graph, /transpose_cuda=clock/);
  assert.match(calls[0].graph, /transpose_cuda=cclock/);
  assert.ok(!calls[0].signal.aborted);
  calls[0].done(log);
  assert.equal(await second, 'scale');
  assert.equal(await prepare(), 'scale');
  reject('scale');
  assert.equal(await prepare(), 'turn');
  reject('turn');
  reject('scale');
  assert.equal(await prepare(), null);
  assert.equal(calls.length, 1);
});

test('Windows only calibrates requested orientations and never compiles a disabled scale', async t => {
  const calls = probes(t);
  const { prepareWindowsFilters: prepare, rejectWindowsFilter: reject } = await import('./windows-filters.mjs?orientations');
  assert.equal(await prepare(undefined, ['upright'], false), null);
  assert.equal(calls.length, 0);
  const native = prepare(undefined, ['upright']);
  assert.match(calls[0].graph, /scale_cuda=368:204/);
  assert.doesNotMatch(calls[0].graph, /transpose|hflip/);
  calls.shift().done(log.replace('scaleclock', 'scaleupright'));
  assert.equal(await native, 'scale');
  const inverse = prepare(undefined, ['reversal'], false);
  assert.match(calls[0].graph, /hflip,vflip,scale=736:408/);
  assert.match(calls[0].graph, /transpose_cuda=reversal,hwdownload/);
  assert.doesNotMatch(calls[0].graph, /scale_cuda/);
  calls.shift().done(log.replace('turnclock', 'turnreversal'));
  assert.equal(await inverse, 'turn');
  const mixed = prepare(undefined, ['upright', 'reversal', 'upright']);
  const same = prepare(undefined, ['reversal', 'upright']);
  assert.equal(calls.length, 1);
  calls.shift().done(log.replace('turnclock', 'turnreversal').replace('scaleclock', 'scalereversal'));
  assert.deepEqual(await Promise.all([mixed, same]), ['turn', 'turn'], 'missing upright results disable scaling');
  reject('scale');
  assert.equal(await prepare(undefined, ['upright']), null);
  assert.deepEqual(calls, []);
});

test('Windows retries a cancelled calibration and accepts an exact CUDA turn on older filter builds', async t => {
  const calls = probes(t);
  const { prepareWindowsFilters: prepare } = await import('./windows-filters.mjs?cancel');
  const stop = new AbortController();
  const cancelled = prepare(stop.signal);
  stop.abort();
  assert.equal(await cancelled, null);
  assert.ok(calls[0].signal.aborted);
  assert.equal(await prepare(stop.signal), null);
  const retry = prepare();
  calls[1].done(null);
  await tick();
  assert.deepEqual(calls.map(c => c.scale), [true, true, false]);
  calls[2].done(log);
  assert.equal(await retry, 'turn');
});

test('A Windows movie preheat shares verified directions and retries only a failed subset', async t => {
  const calls = probes(t);
  const { prepareWindowsFilters: prepare } = await import('./windows-filters.mjs?superset');
  const stop = new AbortController();
  const warming = prepare(stop.signal);
  const actual = prepare(undefined, ['clock']);
  const rotationOnly = prepare(undefined, ['cclock'], false);
  assert.equal(calls.length, 1);
  stop.abort();
  assert.equal(await warming, null);
  assert.ok(!calls[0].signal.aborted);
  calls.shift().done(log);
  assert.equal(await actual, 'scale');
  assert.equal(await rotationOnly, 'turn');
  assert.equal(await prepare(undefined, ['cclock']), 'scale');
  assert.equal(await prepare(undefined, ['clock'], false), 'turn');
  assert.equal(calls.length, 0);
  // An unseen 180-degree transform needs its own evidence.
  const extra = prepare(undefined, ['reversal']);
  assert.match(calls[0].graph, /transpose_cuda=reversal/);
  calls.shift().done(log.replace('turnclock', 'turnreversal').replace('scaleclock', 'scalereversal'));
  assert.equal(await extra, 'scale');

  const { prepareWindowsFilters: retry } = await import('./windows-filters.mjs?subset-failure');
  const broad = retry();
  const narrow = retry(undefined, ['clock']);
  assert.equal(calls.length, 1);
  calls.shift().done(log.replace('scalecclock', 'missing'));
  assert.equal(await broad, 'turn');
  await tick();
  assert.equal(calls.length, 1);
  assert.match(calls[0].graph, /scale_cuda/);
  assert.doesNotMatch(calls[0].graph, /cclock/);
  calls.shift().done(log);
  assert.equal(await narrow, 'scale');
  assert.equal(await retry(undefined, ['clock']), 'scale');
  assert.equal(await retry(undefined, ['cclock'], false), 'turn');
  assert.equal(calls.length, 0);
});

test('Windows refuses a changed turn, missing measurements, and a bad plane or frame in a scale', async t => {
  const calls = probes(t);
  for (const [name, sample, expected] of [
    ['changed-turn', log.replace('y:inf', 'y:99.999'), null],
    ['no-log', 'unrecognized', null],
    ['one-turn', log.replace('turncclock', 'other'), null],
    ['one-scale', log.replace('scaleclock', 'other'), 'turn'],
    ['chroma', log.replace('v:59.16', 'v:45.2'), 'turn'],
    ['luma', log.replace('y:80.38', 'y:70.1'), 'turn'],
    ['one-frame', log.replace('min:65.46', 'min:57.99'), 'turn'],
  ]) {
    const { prepareWindowsFilters: prepare } = await import('./windows-filters.mjs?' + name);
    const result = prepare();
    calls.shift().done(sample);
    await tick();
    if (calls.length) calls.shift().done(sample);
    assert.equal(await result, expected);
    assert.equal(await prepare(), expected);
    assert.deepEqual(calls, []);
  }
});

test('Windows optional CUDA filter calibration on the installed FFmpeg', { skip: process.platform !== 'win32' }, async t => {
  const mode = await prepareWindowsFilters();
  if (!mode) return t.skip('no verified P010 CUDA filter chain');
  assert.ok(mode === 'turn' || mode === 'scale' || mode === 'scale444');
  t.diagnostic('Verified CUDA P010 mode ' + mode);
});
