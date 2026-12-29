import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import files, { mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { canPrepareAhead, copyNeed, gradeKey, gradedCopies, playbackColorTags, prepareParts, preparePreviewMatrix, readyPreviewMatrix, seekableCopies, waitSharedCopy, writeParts } from './seekable.mjs';

test('replacing a LUT without changing its size or mtime invalidates the grade', async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-grade-replaced-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'clip.mp4'), lut = join(root, 'look.cube'), other = join(root, 'other.cube');
  await writeFile(file, '');
  await writeFile(lut, 'LUT_1D_SIZE 2\n0 0 0\n1 1 1\n');
  await writeFile(other, 'LUT_1D_SIZE 2\n0 0 0\n1 1 0\n');
  for (const f of [lut, other]) await utimes(f, 1_700_000_000, 1_700_000_000);
  const original = gradeKey(file, [lut]);
  assert.ok(original);
  await rename(other, lut);
  assert.ok(gradeKey(file, [lut]));
  assert.notEqual(gradeKey(file, [lut]), original);
});

test('Windows grades share a stream probe and a staged LUT while keeping separate frame ranges', {
  skip: process.platform !== 'win32' || ['ffmpeg', 'ffprobe'].some(tool => spawnSync(tool, ['-version'], { windowsHide: true }).status !== 0),
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-grade-batch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'clip.mp4'), lut = join(root, 'look.cube');
  await writeFile(lut, 'LUT_1D_SIZE 2\n0 0 0\n1 1 0.5\n');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=128x96:r=12:d=4', '-c:v', 'libx264', file], { windowsHide: true });
  const cuts = [0, 1, 2, 3].map(from => ({ file, luts: [lut], range: { from, to: from + 1 } }));
  const probes = t.mock.method(childProcess, 'execFile');
  const reads = t.mock.method(fs, 'readFileSync');
  syncBuiltinESMExports();
  t.after(() => { probes.mock.restore(); reads.mock.restore(); syncBuiltinESMExports(); });
  const copies = await gradedCopies(cuts, root, { fine: true });
  assert.equal(copies.size, cuts.length);
  assert.equal(probes.mock.calls.filter(c => c.arguments[0] === 'ffprobe').length, 1);
  assert.equal(reads.mock.calls.filter(c => c.arguments[0] === lut).length, 2, 'one fingerprint and one staging read');
  for (const cut of cuts) assert.ok(copies.has(gradeKey(file, [lut], true, cut.range)));
});

for (const busy of [false, true]) test('independent preview and export caches publish one graded copy for the same cut'
  + (busy ? ' when the marker is busy' : ''), {
  skip: !['darwin', 'win32'].includes(process.platform) || ['ffmpeg', 'ffprobe'].some(tool => spawnSync(tool, ['-version'], { windowsHide: true }).status !== 0),
  timeout: 30_000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-grade-shared-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'clip.mp4'), lut = join(root, 'look.cube');
  await writeFile(lut, 'LUT_1D_SIZE 2\n0 0 0\n1 1 0.5\n');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=2', '-c:v', 'libx264', file], { windowsHide: true });
  const preview = await import('./seekable.mjs?isolated-preview');
  // A Windows sharing violation can reject the exclusive open even while
  // the file is visible. Keep both real producers and the real lock file.
  if (busy) {
    const open = files.open, contended = Promise.withResolvers();
    let owner;
    const marker = t.mock.method(files, 'open', async (...args) => {
      if (args[1] !== 'wx' || !basename(args[0]).startsWith('openfilm-grade-')) return open(...args);
      if (!owner) {
        owner = open(...args);
        await contended.promise;
        return owner;
      }
      await owner;
      contended.resolve();
      throw Object.assign(new Error('sharing violation'), { code: 'EBUSY' });
    });
    t.after(() => { marker.mock.restore(); syncBuiltinESMExports(); });
  }
  const run = t.mock.method(childProcess, 'spawn');
  syncBuiltinESMExports();
  t.after(() => { run.mock.restore(); syncBuiltinESMExports(); });
  const cuts = [{ file, luts: [lut], range: { from: 0, to: 2 } }];
  const [a, b] = await Promise.all([gradedCopies(cuts, root), preview.gradedCopies(cuts, root)]);
  assert.equal(a.size, 1);
  assert.deepEqual(a, b);
  // Encoder fallback can retry the same temporary file. A second producer
  // would instead have a separate randomized part.
  const outputs = run.mock.calls.flatMap(c => c.arguments[0] === 'ffmpeg'
    && c.arguments[1].some(a => a.includes('lut1d=file=')) ? [c.arguments[1].at(-1)] : []);
  assert.equal(new Set(outputs).size, 1);
});

test('Windows grade waiters can cancel during a bounded source probe without stopping the owner', {
  skip: process.platform !== 'win32', timeout: 3000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-grade-cancel-'));
  const file = join(root, 'clip.mp4'), lut = join(root, 'look.cube');
  await writeFile(file, '');
  await writeFile(lut, 'LUT_1D_SIZE 2\n0 0 0\n1 1 1\n');
  const exec = t.mock.method(childProcess, 'execFile', (_name, _args, opts, done) => {
    opts.signal.addEventListener('abort', () => done(new Error('cancelled')), { once: true });
  });
  syncBuiltinESMExports();
  t.after(async () => { exec.mock.restore(); syncBuiltinESMExports(); await rm(root, { recursive: true, force: true }); });
  const a = new AbortController(), b = new AbortController();
  const clips = [{ file, luts: [lut] }];
  const owner = gradedCopies(clips, root, { signal: a.signal, failed: () => assert.fail('owner cancelled') });
  const waiter = gradedCopies(clips, root, { signal: b.signal, failed: () => assert.fail('waiter cancelled') });
  assert.equal(exec.mock.callCount(), 1);
  assert.equal(exec.mock.calls[0].arguments[2].timeout, 20_000);
  assert.equal(exec.mock.calls[0].arguments[2].signal, a.signal);
  b.abort();
  assert.equal((await waiter).size, 0);
  assert.equal(a.signal.aborted, false);
  a.abort();
  assert.equal((await owner).size, 0);
});

test('only the last playback reader stops the writer and a late successful exit cannot publish its part', { timeout: 5000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-copy-readers-'));
  const file = join(root, 'clip.mov'), seek = join(root, '.openfilm/cache/seek');
  await writeFile(file, 'source');
  const runs = [];
  const probe = t.mock.method(childProcess, 'execFile', (_name, _args, _opts, done) =>
    done(null, JSON.stringify({ streams: [{ codec_name: 'prores', width: 640, height: 360, avg_frame_rate: '30/1' }] })));
  const spawn = t.mock.method(childProcess, 'spawn', (name, args) => {
    assert.equal(name, 'ffmpeg');
    const part = args.at(-1);
    fs.writeFileSync(part, 'finished copy');
    const proc = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(), exitCode: null, signalCode: null, kill: t.mock.fn(),
    });
    runs.push({ proc, part });
    return proc;
  });
  syncBuiltinESMExports();
  t.after(async () => {
    probe.mock.restore(); spawn.mock.restore(); syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const ask = signal => seekableCopies([file], root, { plays: async () => false, fine: true, signal });
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const first = new AbortController(), last = new AbortController();
  const owner = ask(first.signal);
  await turn();
  let returned = false;
  const waiter = ask(last.signal).finally(() => { returned = true; });
  await turn();
  assert.equal(runs.length, 1);
  first.abort();
  assert.equal((await owner).size, 0);
  assert.equal(runs[0].proc.kill.mock.callCount(), 0);
  last.abort();
  await turn();
  assert.equal(runs[0].proc.kill.mock.callCount(), 1);
  assert.equal(returned, false);
  runs[0].proc.emit('close', 0);
  assert.equal((await waiter).size, 0);
  assert.deepEqual(fs.readdirSync(seek), []);

  const detached = new AbortController();
  const again = ask(detached.signal);
  await turn();
  const survivor = ask();
  await turn();
  detached.abort();
  assert.equal((await again).size, 0);
  assert.equal(runs.length, 2);
  assert.equal(runs[1].proc.kill.mock.callCount(), 0);
  runs[1].proc.emit('close', 0);
  const copy = (await survivor).get(file);
  assert.equal(await readFile(copy, 'utf8'), 'finished copy');
  assert.equal(fs.existsSync(runs[1].part), false);

  // A reader can also leave while an indexer is blocking the final rename.
  await rm(copy);
  const locked = new AbortController();
  const writing = ask(locked.signal);
  await turn();
  const move = t.mock.method(fs, 'renameSync', () => {
    locked.abort();
    throw Object.assign(new Error('busy'), { code: 'EPERM' });
  });
  syncBuiltinESMExports();
  try {
    runs[2].proc.emit('close', 0);
    assert.equal((await writing).size, 0);
    assert.equal(move.mock.callCount(), 1);
    assert.equal(fs.existsSync(copy), false);
    assert.equal(fs.existsSync(runs[2].part), false);
  } finally { move.mock.restore(); syncBuiltinESMExports(); }
});

test('a cancelled copy waiter detaches without stopping the owner or losing a late rejection', { timeout: 2000 }, async () => {
  const job = Promise.withResolvers();
  const stop = new AbortController();
  const waiter = waitSharedCopy(job.promise, stop.signal);
  const peer = waitSharedCopy(job.promise, new AbortController().signal);
  stop.abort();
  assert.equal(await waiter, 'cancelled');
  job.resolve('made');
  assert.equal(await peer, 'made');
  assert.equal(await job.promise, 'made');
  const later = Promise.withResolvers();
  assert.equal(await waitSharedCopy(later.promise, stop.signal), 'cancelled');
  later.reject(new Error('failed after cancellation'));
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(waitSharedCopy(Promise.reject(new Error('owner failed')), new AbortController().signal), /owner failed/);
});

test('Windows master copies share one worker below 4 GiB free or committable, and keep both at the boundary', async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-copy-memory-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = ['first.mkv', 'second.mkv', 'third.mkv'].map(name => join(root, name));
  for (const file of files) await writeFile(file, 'source');
  let free = 0, active = 0, peak = 0;
  const memory = t.mock.method(os, 'freemem', () => free);
  // Hold each probe until the next turn so two workers always overlap, regardless of encoder speed.
  const probe = t.mock.method(childProcess, 'execFile', (_tool, _args, _opts, done) => {
    peak = Math.max(peak, ++active);
    setImmediate(() => { active--; done(null, '{"streams":[]}'); });
  });
  syncBuiltinESMExports();
  t.after(() => { memory.mock.restore(); probe.mock.restore(); syncBuiltinESMExports(); });
  const boundary = 4 * 2 ** 30, windows = process.platform === 'win32';
  /* #675: 13.6 GB of RAM free while what Windows could still commit was nearly gone */
  for (const [bytes, commit, fine, expected] of [[boundary - 1, undefined, true, windows ? 1 : 2],
    [boundary, undefined, true, 2], [boundary - 1, undefined, false, 2],
    [16 * 2 ** 30, boundary - 1, true, windows ? 1 : 2], [16 * 2 ** 30, boundary, true, 2], [16 * 2 ** 30, boundary - 1, false, 2]]) {
    free = bytes;
    peak = 0;
    const progress = [];
    await seekableCopies(files, root, { fine, commit, onFile: n => progress.push(n) });
    assert.deepEqual(progress, [1, 2, 3]);
    assert.equal(peak, expected, 'free=' + bytes + ', commit=' + commit + ', fine=' + fine);
  }
});

test('Windows playback colour probe is time bounded and propagates owner cancellation', {
  skip: process.platform !== 'win32', timeout: 2000,
}, async t => {
  const stop = new AbortController();
  let count = 0;
  const exec = t.mock.method(childProcess, 'execFile', (name, args, opts, done) => {
    count++;
    assert.equal(name, 'ffprobe');
    assert.equal(opts.timeout, 20_000);
    assert.ok(opts.signal && opts.windowsHide);
    assert.ok(args.includes('stream=color_primaries,color_transfer,color_space,color_range'));
    if (count === 1) done(null, JSON.stringify({ streams: [{ color_range: 'pc' }] }));
    else if (count === 2) done(new Error('timed out'));
    else {
      assert.equal(opts.signal, stop.signal);
      opts.signal.addEventListener('abort', () => done(new Error('killed')), { once: true });
    }
  });
  syncBuiltinESMExports();
  t.after(() => { exec.mock.restore(); syncBuiltinESMExports(); });
  assert.deepEqual(await playbackColorTags('input.mp4'), { color_range: 'pc' });
  assert.deepEqual(await playbackColorTags('input.mp4'), {});
  const reading = playbackColorTags('input.mp4', stop.signal);
  stop.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  await assert.rejects(playbackColorTags('input.mp4', stop.signal), { name: 'AbortError' });
  assert.equal(count, 3);
});

test('Windows MJPEG AVI playback copies convert full-range 601 samples to limited 709 before browser playback', {
  skip: process.platform !== 'win32' || ['ffmpeg', 'ffprobe'].some(tool => spawnSync(tool, ['-version'], { windowsHide: true }).status !== 0),
  timeout: 30_000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-mjpeg-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'four bars.AVI');
  const bars = ['color=c=0x383838:s=320x180:r=24:d=0.25', ...['0xE0E0E0', 'red', 'blue'].map((color, i) =>
    `drawbox=x=${80 * (i + 1)}:y=0:w=80:h=ih:color=${color}:t=fill`)];
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { windowsHide: true });
  ffmpeg('-f', 'lavfi', '-i', bars.join(','), '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '2', file);
  const tags = await playbackColorTags(file);
  assert.deepEqual([tags.codec_name, tags.color_range, tags.color_space], ['mjpeg', 'pc', 'bt470bg']);
  // The master copy uses software encoding. It needs the AVI colour probe even with no hardware encoder.
  const copies = await seekableCopies([file], root, { fine: true, plays: async () => false });
  const copy = copies.get(file);
  assert.ok(copy);
  assert.deepEqual(await playbackColorTags(copy), {
    color_range: 'tv', color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709',
  });
  // Re-labelling unchanged YUV as limited range would distort both greys and saturated colours.
  const rgb = input => ffmpeg('-i', input, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1');
  const source = rgb(file), result = rgb(copy);
  for (const x of [40, 120, 200, 280]) {
    const at = (90 * 320 + x) * 3;
    for (let i = at; i < at + 3; i++) assert.ok(Math.abs(source[i] - result[i]) <= 6, 'Changed colour at x=' + x);
  }
});

test('Windows defers only optional AVC recording copies with a verified clock and geometry', {
  skip: process.platform !== 'win32',
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-seek-ahead-'));
  const file = join(root, 'recording.mp4');
  const stream = {
    codec_name: 'h264', codec_tag_string: 'avc1', is_avc: 'true', profile: 'High',
    pix_fmt: 'yuvj420p', color_range: 'pc', color_space: 'bt470bg', color_transfer: 'bt709', color_primaries: 'bt709',
    width: 1920, height: 1080, field_order: 'progressive', has_b_frames: 0, nb_frames: '21505',
    start_time: '0.000000', duration: '710.005000',
  };
  const format = { start_time: '0.000000', duration: '710.005000' };
  let response, probes = 0;
  const exec = t.mock.method(childProcess, 'execFile', (tool, args, opts, done) => {
    probes++;
    assert.equal(tool, 'ffprobe');
    assert.equal(args.at(-1), file);
    assert.match(args[args.indexOf('-show_entries') + 1], /stream=[^:]*\bduration\b/);
    assert.ok(opts.signal && opts.windowsHide);
    if (response) done(null, JSON.stringify(response));
    else done(new Error('volume unavailable'));
  });
  syncBuiltinESMExports();
  t.after(async () => {
    exec.mock.restore();
    syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  });
  let revision = 0;
  const check = async (patch, container = {}) => {
    response = patch && { streams: [{ ...stream, ...patch }], format: { ...format, ...container } };
    await writeFile(file, Buffer.alloc(++revision));
    return canPrepareAhead(file);
  };
  assert.equal(await check({}), true);
  assert.equal(await canPrepareAhead(file), true);
  assert.equal(probes, 1, 'a changed source must be checked again, a repeated request need not be');
  assert.equal(await check({ pix_fmt: 'yuv420p', color_space: 'bt709', color_range: 'tv', sample_aspect_ratio: '1:1' }), true);
  for (const patch of [
    { codec_name: 'hevc' }, { codec_tag_string: 'avc3' }, { profile: 'High 10' }, { has_b_frames: 1 },
    { field_order: 'tt' }, { sample_aspect_ratio: '4:3' }, { tags: { rotate: '90' } },
    { side_data_list: [{ side_data_type: 'Frame Cropping' }] }, { tags: { alpha_mode: '1' } },
    { view_ids_available: '0,1' }, { pix_fmt: 'yuv420p10le' }, { color_transfer: 'smpte2084' },
    { color_primaries: 'bt2020' }, { color_space: undefined }, { duration: undefined },
    { start_time: '0.2' }, { nb_frames: undefined }, { width: 7680 }, { height: 1079 },
  ]) assert.equal(await check(patch), false, JSON.stringify(patch));
  assert.equal(await check({}, { start_time: '0.1' }), false);
  assert.equal(await check({ duration: '600' }, { duration: '600' }), false);
  assert.equal(await check(null), false);
  await assert.rejects(canPrepareAhead(file, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(probes, revision);
});

test('a short draft render prepares only bounded, slow-to-seek HD sources', {
  skip: process.platform !== 'win32' || ['ffmpeg', 'ffprobe'].some(tool => spawnSync(tool, ['-version'], { windowsHide: true }).status !== 0),
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'film-draft-seek-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const source = (name, size, seconds, gop) => {
    const file = join(root, name + '.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=s=${size}:r=4:d=${seconds}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', String(gop), file], { windowsHide: true });
    return file;
  };
  const hd = source('short', '1080x1920', 3, 12);
  assert.equal((await copyNeed(hd, { slow: 'draft' }))?.why, 'slow');
  assert.equal(await copyNeed(hd, { slow: false }), null);
  for (const file of [source('long', '1920x1080', 31, 12), source('sd', '640x360', 3, 12), source('intra', '1920x1080', 3, 1)]) {
    assert.equal(await copyNeed(file, { slow: 'draft' }), null);
  }
});

test('Windows SD AVC with only a 709 matrix gets a shared copy with identical pixels, sound and clocks', {
  skip: process.platform !== 'win32' || ['ffmpeg', 'ffprobe'].some(tool => spawnSync(tool, ['-version'], { windowsHide: true }).status !== 0),
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'film-matrix-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-loglevel', 'error', ...args], { windowsHide: true });
  const write = (name, height, ...tags) => {
    const path = join(root, name + '.mp4');
    ffmpeg('-f', 'lavfi', '-i', `testsrc2=size=640x${height}:rate=30:duration=0.3`,
      '-f', 'lavfi', '-i', 'sine=duration=0.3', '-c:v', 'libx264', '-c:a', 'aac',
      '-colorspace', 'bt709', '-color_range', 'tv', ...tags, path);
    return path;
  };
  const file = write('剪口', 360);
  const original = await readFile(file);
  const pending = preparePreviewMatrix(file, root);
  assert.equal(preparePreviewMatrix(file, root), pending);
  await pending;
  const copy = readyPreviewMatrix(file, root);
  assert.ok(copy && copy !== file);
  assert.deepEqual(await readFile(file), original);
  const frames = path => ffmpeg('-i', path, '-map', '0:v', '-map', '0:a', '-fps_mode', 'passthrough', '-f', 'framehash', '-');
  assert.deepEqual(frames(copy), frames(file));
  const tags = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=color_primaries,color_transfer,color_space,color_range', '-of', 'json', copy], { windowsHide: true })).streams[0];
  assert.deepEqual(tags, { color_primaries: 'bt709', color_transfer: 'bt709', color_space: 'bt709', color_range: 'tv' });
  assert.equal((await seekableCopies([file], root, { plays: async () => true, slow: true })).size, 0);
  const blocked = join(root, 'blocked');
  await writeFile(blocked, 'cannot create a cache here');
  await preparePreviewMatrix(file, blocked);
  assert.equal(readyPreviewMatrix(file, blocked), null);
  await rm(blocked);
  await mkdir(blocked);
  assert.equal(preparePreviewMatrix(file, blocked), undefined, 'subsequent ranges stay on the original after failure');
  await writeFile(file, original);
  await preparePreviewMatrix(file, blocked);
  assert.ok(readyPreviewMatrix(file, blocked), 'a new source revision can make its own copy');
  for (const other of [write('hd', 720), write('full', 180, '-color_range', 'pc'),
    write('explicit', 180, '-vf', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-color_primaries', 'bt709', '-color_trc', 'bt709')]) {
    const input = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=height,color_range,color_transfer,color_primaries', '-of', 'json', other], { windowsHide: true })).streams[0];
    assert.ok(input.height === 720 || input.color_range === 'pc' || (input.color_primaries === 'bt709' && input.color_transfer === 'bt709'));
    await preparePreviewMatrix(other, root);
    assert.equal(readyPreviewMatrix(other, root), null, other);
  }
});

function mockCutReads(t, read) {
  const exec = t.mock.method(childProcess, 'execFile', (file, args, opts, done) => {
    assert.equal(file, 'ffprobe');
    const at = Number(args[args.indexOf('-read_intervals') + 1].split('%')[0]);
    read(at, opts.signal, done);
  });
  syncBuiltinESMExports();
  t.after(() => { exec.mock.restore(); syncBuiltinESMExports(); });
}

test('a failed part stops the queue and preserves the first encoder error after active writers close', async t => {
  mockCutReads(t, (at, _signal, done) => done(null, String(at)));
  const busy = new Error('OpenEncodeSessionEx failed: out of memory (10)');
  const hold = Promise.withResolvers();
  const started = [];
  let finished = false;
  const pending = writeParts('camera.mp4', 'unused.mp4', {
    parts: [[0, 1], [10, 11], [20, 21], [30, 31]], coding: ['-c:v', 'h264_nvenc'], together: 2,
    async encode(_input, _coding, out) {
      started.push(basename(out));
      if (started.length === 1) throw busy;
      await hold.promise;
      await writeFile(out, '');
    },
  });
  const failure = assert.rejects(pending, error => error === busy).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  const early = finished;
  hold.resolve();
  await failure;
  assert.equal(early, false, 'no retry or cleanup before both encoders exit');
  assert.deepEqual(started, ['0.ts', '1.ts']);
});

test('short transport streams reach the concat probe size using only null packets', async t => {
  mockCutReads(t, (at, _signal, done) => done(null, String(at)));
  const packet = Buffer.alloc(188, 0x47);
  const short = Buffer.alloc(9 * 188, packet), full = Buffer.alloc(12 * 188, packet);
  await writeParts('camera.mp4', 'unused.mp4', {
    parts: [[10, 18]], coding: [],
    async encode(_input, _coding, out, cwd) {
      if (!cwd) return writeFile(out, basename(out) === '0.ts' ? short : full);
      const first = await readFile(join(cwd, '0.ts'));
      assert.deepEqual(first.subarray(0, short.length), short);
      const padding = Buffer.alloc(188, 0xff);
      padding.set([0x47, 0x1f, 0xff, 0x10]);
      assert.deepEqual(first.subarray(short.length), Buffer.concat([padding, padding]));
      assert.deepEqual(await readFile(join(cwd, '1.ts')), full);
    },
  });
});

test('partial copies bound packet probes and reuse the ordered cut times across encoder retries', async t => {
  const parts = Array.from({ length: 12 }, (_, i) => [i * 10, i * 10 + 1]);
  const controller = new AbortController();
  const seen = [];
  let peak = 0, active = 0;
  mockCutReads(t, (at, signal, done) => {
    assert.equal(signal, controller.signal);
    seen.push(at);
    peak = Math.max(peak, ++active);
    const finish = () => { active--; done(null, String(at)); };
    if (at === 0) setImmediate(finish);
    else queueMicrotask(finish);
  });
  const write = await prepareParts('camera.mp4', parts, Infinity, controller.signal);
  assert.ok(peak > 1 && peak <= 4, 'bounded concurrent reads');
  await assert.rejects(write('unused.mp4', { coding: [], together: 1, async encode() { throw new Error('busy'); } }), /busy/);
  const cuts = [];
  let list;
  await write('unused.mp4', { coding: [], async encode(input, _coding, out, cwd) {
    if (cwd) list = await readFile(join(cwd, 'parts.ffconcat'), 'utf8');
    else {
      cuts.push(Number(input[input.indexOf('-ss') + 1]));
      await writeFile(out, '');
    }
  } });
  assert.deepEqual(seen, parts.map(([start]) => start));
  assert.deepEqual(cuts, seen, 'completion order cannot change the clock');
  assert.deepEqual([...list.matchAll(/file '(\d+)\.ts'/g)].map(match => Number(match[1])), parts.map((_, i) => i));
  controller.abort();
  await assert.rejects(write('unused.mp4', { coding: [], async encode() { assert.fail('cancelled'); } }), { name: 'AbortError' });
});
