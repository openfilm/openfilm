import assert from 'node:assert/strict';
import child, { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { asIsCopies, cameraCaptureFrames, cameraCompositionCopies } from './seekable.mjs';

test('Mac AVCHD draws packet boundaries and reuses only adjacent interior pictures', {
  skip: process.platform !== 'darwin',
}, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'openfilm-clock-'));
  const source = join(folder, 'clip.MTS');
  const copy = join(folder, 'playback.mp4');
  const shape = { codec_name: 'h264', width: 1440, height: 1080, sample_aspect_ratio: '4:3' };
  const original = {
    streams: [{ ...shape, field_order: 'tt', start_time: '1.04' }],
    format: { start_time: '1', duration: '0.2' },
    frames: [{ best_effort_timestamp_time: '1' }],
  };
  const progressive = { ...shape, field_order: 'progressive', time_base: '1/90000' };
  const ordered = [0, 3600, 7200, 10800, 14400].map(pts => ({ pts, duration: 3600 }));
  let packets = ordered.toReversed(), track = progressive, failure = null;
  const probe = t.mock.method(child, 'execFile', (file, args, options, callback) => {
    assert.equal(file, 'ffprobe');
    assert.ok([source, copy].includes(args.at(-1)));
    const payload = args.at(-1) === copy ? { packets, streams: [track] } : original;
    queueMicrotask(() => callback(failure, JSON.stringify(payload)));
  });
  t.after(async () => {
    probe.mock.restore();
    syncBuiltinESMExports();
    await rm(folder, { force: true, recursive: true });
  });
  syncBuiltinESMExports();
  await writeFile(source, 'camera clock fixture');
  const draw = (signal) => cameraCaptureFrames(source, copy, 60, 12, signal);
  assert.deepEqual([...(await draw())], [0, 1, 3, 5, 8, 10]);
  // The first and second samples in a packet must both be drawn if the first is on an edge.
  for (const first of [4499, 4500, 4501]) {
    packets = [{ pts: 0, duration: first }, { pts: first, duration: 13500 - first }, { pts: 13500, duration: 4500 }];
    assert.deepEqual([...(await draw())], [0, 1, 3, 4, 9, 10]);
  }
  for (const invalid of [[], ordered.slice(1), [ordered[0], ordered[2]], [ordered[0], ordered[0]],
    [ordered[0], { pts: 3600 }]]) {
    packets = invalid;
    assert.equal(await draw(), null);
  }
  packets = ordered;
  for (const wrong of [{ field_order: 'tt' }, { time_base: '1/600' }, { width: 1920 }, { codec_name: 'hevc' }]) {
    track = { ...progressive, ...wrong };
    assert.equal(await draw(), null);
  }
  track = progressive;
  failure = new Error('failed to read packet clock');
  assert.equal(await draw(), null);
  await assert.rejects(draw(AbortSignal.abort()), { name: 'AbortError' });
});

test('Mac composition checks small matrix-only AVC using the unlifted copy without changing its frames or clock', {
  skip: process.platform !== 'darwin',
}, async (t) => {
  try { child.execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { return t.skip('no ffmpeg'); }
  const folder = await mkdtemp(join(tmpdir(), 'openfilm-colors-'));
  t.after(() => rm(folder, { force: true, recursive: true }));
  const src = join(folder, 'clip.mp4');
  const encode = (height, tags = 'colour_primaries=2:transfer_characteristics=2', extra = []) =>
    child.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=256x${height}:rate=24`,
      '-frames:v', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-bf', '0', '-video_track_timescale', '24000',
      '-bsf:v', `h264_metadata=matrix_coefficients=1:video_full_range_flag=0:${tags}`, ...extra, src]);
  const info = (file) => JSON.parse(child.execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'packet=pts,duration:stream=time_base,color_space,color_transfer,color_primaries', '-of', 'json', file]));
  const pixels = (file) => child.execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-']);
  const plan = () => cameraCompositionCopies([src], folder);
  encode(144);
  const before = info(src);
  const copy = (await plan()).get(src);
  assert.ok(copy && copy !== src);
  assert.equal((await plan()).get(src), copy);
  const after = info(copy);
  assert.deepEqual(info(src), before);
  assert.deepEqual(after.packets, before.packets);
  assert.equal(after.streams[0].time_base, before.streams[0].time_base);
  assert.deepEqual(pixels(copy), pixels(src));
  assert.equal(after.streams[0].color_space, 'bt709');
  assert.equal(after.streams[0].color_primaries, 'bt709');
  assert.equal(after.streams[0].color_transfer, 'iec61966-2-1');
  // Replacing the source at the same path must not resurrect the eligible copy.
  encode(360);
  assert.equal((await plan()).size, 0);
  encode(144, 'colour_primaries=1:transfer_characteristics=1');
  assert.equal((await plan()).size, 0);
  encode(144, undefined, ['-output_ts_offset', '1']);
  assert.equal((await plan()).size, 0);
});

// Ask the demuxer for the table written to the file. The default H.264 parser also calls
// non-IDR I pictures keyframes, obscuring the difference we are testing.
function clock(path) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-fflags', '+noparse+nofillin', '-i', path,
    '-select_streams', 'v:0', '-show_entries', 'packet=pts,dts,duration,flags:stream=profile,time_base,color_transfer', '-of', 'json'],
  { encoding: 'utf8' }));
}

test('the Mac sRGB copy keeps lossless AVC random access points and presentation times', {
  skip: process.platform !== 'darwin',
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-avc-clock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  if (!encoders.stdout?.includes('libx264')) return t.skip('requires libx264');
  const src = join(root, 'noise.mov');
  const frames = Buffer.alloc(96 * 54 * 3 / 2 * 55, 128);
  let seed = 8831;
  for (let i = 0; i < 55; i++) {
    for (let p = 0; p < 96 * 54; p++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      frames[i * 96 * 54 * 3 / 2 + p] = 27 + (seed >>> 24) % 3;
    }
  }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', '96x54', '-r', '30',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709', '-i', 'pipe:0',
    '-c:v', 'libx264', '-qp', '0', '-threads', '1', '-preset', 'veryfast', '-color_range', 'tv', '-colorspace', 'bt709',
    '-color_trc', 'bt709', '-color_primaries', 'bt709', src], { input: frames });
  const before = clock(src);
  assert.equal(before.streams[0].profile, 'High 4:4:4 Predictive');
  assert.equal(before.packets.length, 55);
  const made = await asIsCopies([src], root, { room: () => 8 * 2 ** 30 });
  const out = made.get(src);
  assert.ok(out);
  const after = clock(out);
  assert.equal(after.streams[0].color_transfer, 'iec61966-2-1');
  assert.equal(after.streams[0].time_base, before.streams[0].time_base);
  assert.deepEqual(after.packets, before.packets);
  assert.equal((await asIsCopies([src], root)).get(src), out);
});
