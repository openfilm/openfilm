import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkedSurfaceHash, checkSurface } from './surface-check.mjs';

const tools = spawnSync('ffprobe', ['-version'], { windowsHide: true }).status === 0 &&
  /\blibx264\b/.test(spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { windowsHide: true, encoding: 'utf8' }).stdout);
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { input, windowsHide: true });
const reference = color => ffmpeg(['-f', 'lavfi', '-i', 'color=c=' + color + ':s=128x72', '-frames:v', '1',
  '-threads:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);

for (const [num, den] of [[30, 1], [30000, 1001]]) {
  test('surface verification selects only requested keyframes on the ' + num + '/' + den + ' clock',
    { skip: !tools, timeout: 30_000 }, async t => {
      const dir = await mkdtemp(join(tmpdir(), 'openfilm-surface-'));
      t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
      const file = join(dir, '表面 验证.mp4');
      const rate = num + '/' + den;
      // Feed Annex B through the same copy-and-retime step as WebCodecs.
      // Keyframe 2 is intentionally omitted from the comparison.
      const raw = ffmpeg(['-f', 'lavfi', '-i', 'color=black:s=128x72:r=' + rate +
        ",drawbox=c=white:t=fill:enable='between(n,3,5)'", '-frames:v', '8', '-c:v', 'libx264',
        '-profile:v', 'high', '-threads:v', '1', '-bf', '0', '-g', '2', '-sc_threshold', '0',
        '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
        '-f', 'h264', 'pipe:1']);
      ffmpeg(['-r', rate, '-f', 'h264', '-i', 'pipe:0', '-c:v', 'copy', '-bsf:v',
        'h264_metadata=tick_rate=' + (2 * num) + '/' + den +
        ':colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
        '-video_track_timescale', String(den === 1 ? 1000 * num : num), file], raw);
      const black = reference('black'), white = reference('white');
      const opts = { size: { w: 128, h: 72 }, count: 8, rate: { num, den },
        reference: new Map([[6, black], [4, white], [0, black]]) };
      const hash = await checkSurface(file, opts);
      assert.match(hash, /^SHA256:[0-9a-f]{64}$/);
      assert.equal(await checkedSurfaceHash(file, { size: opts.size, rate: opts.rate, count: 8 }), hash);
      await assert.rejects(checkedSurfaceHash(file, { ...opts, count: 7 }), /AVC stream/);
      const check = change => checkSurface(file, { ...opts, ...change });
      assert.equal(await check({ reference: new Map([[4, white]]) }), hash);
      await assert.rejects(check({ reference: new Map([[1, black]]) }), /packet at frame 1/);
      await assert.rejects(check({ reference: new Map([[0, black], [4, black]]) }), /mismatch at frame 4/);
      const stale = new Map([[0, black], [4, black]]);
      const reads = [];
      const recapture = async frame => { reads.push(frame); return white; };
      assert.equal(await check({ reference: stale, recapture }), hash);
      assert.deepEqual(reads, [4, 4]);
      assert.equal(stale.get(4), black);
      // Disagreeing new pictures, another bad reference or invalid packet
      // metadata must all fail the segment, with no further attempts.
      const changing = [white, black];
      await assert.rejects(check({ reference: stale, recapture: async () => changing.shift() }), /mismatch at frame 4/);
      await assert.rejects(check({ reference: new Map([[4, black], [6, white]]), recapture }), /mismatch at frame 6/);
      await assert.rejects(check({ reference: stale, recapture, count: 9 }), /AVC stream/);
      assert.deepEqual(reads, [4, 4, 4, 4]);
      await assert.rejects(check({ count: 9 }), /AVC stream/);
      await assert.rejects(check({ rate: { num: 24, den: 1 } }), /AVC stream/);
      await assert.rejects(check({ reference: new Map([[8, black]]) }), /PNG reference/);
      await assert.rejects(check({ reference: new Map() }), /missing reference/);
      await assert.rejects(check({ signal: AbortSignal.abort() }), { name: 'AbortError' });
    });
}

test('surface admission rejects incorrect AVC metadata, packet clocks and individual bad planes', async t => {
  const stream = { codec_name: 'h264', profile: 'High', pix_fmt: 'yuv420p', color_range: 'tv',
    color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709', width: 128, height: 72,
    time_base: '1/24000', nb_frames: '2', has_b_frames: 0, duration_ts: 2000, extradata_hash: 'SHA256:' + 'a'.repeat(64) };
  const key = { pts: 0, dts: 0, duration: 1000, size: '28', flags: 'K__' };
  const next = { ...key, pts: 1000, dts: 1000, flags: '___' };
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000008000000048', 'hex');
  const opts = { size: { w: 128, h: 72 }, rate: { num: 24, den: 1 }, count: 2, reference: new Map([[0, png]]) };
  let streams = [stream], packets = [key, next], stats = '';
  let timeout = false;
  const mock = t.mock.method(childProcess, 'execFile', (tool, args, options, done) => {
    assert.ok(options.timeout > 0 && options.timeout <= 15_000 && options.windowsHide);
    assert.equal(options.killSignal, 'SIGKILL');
    assert.ok(options.maxBuffer > 0);
    queueMicrotask(() => {
      if (timeout) done(new Error('private path'), '', 'private diagnostic');
      else done(null, tool === 'ffprobe' ? JSON.stringify({ streams, packets }) : stats, '');
    });
    return {};
  });
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  const check = () => checkSurface('segment.mp4', opts);
  for (const invalid of [{ profile: 'Main' }, { has_b_frames: 1 }, { color_range: 'pc' }, { color_space: 'bt470bg' },
    { color_primaries: 'bt2020' }, { color_transfer: 'smpte2084' }, { pix_fmt: 'yuv420p10le' }, { height: 70 },
    { extradata_hash: 'N/A' }, { time_base: '1/24' }, { duration_ts: 1999 }]) {
    streams = [{ ...stream, ...invalid }];
    await assert.rejects(check(), /AVC stream/);
  }
  streams = [stream];
  packets = [{ ...key, flags: '___' }, next];
  await assert.rejects(check(), /packet at frame 0/);
  for (const invalid of [{ pts: 999 }, { dts: 1001 }, { duration: 999 }, { flags: '_C_' }, { size: '0' }]) {
    packets = [key, { ...next, ...invalid }];
    await assert.rejects(check(), /packet at frame 1/);
  }
  packets = [key, next];
  const pass = 'n:1 Y:0.995 U:0.990 V:0.990 All:0.992 (21.123)';
  for (const plane of ['Y', 'U', 'V', 'All']) {
    stats = pass.replace(plane + ':0.99', plane + ':0.95');
    await assert.rejects(check(), /mismatch at frame 0/);
  }
  stats = pass + '\n' + pass;
  await assert.rejects(check(), /Incomplete/);
  stats = pass;
  assert.equal(await check(), stream.extradata_hash);
  const controller = new AbortController();
  const pending = checkSurface('segment.mp4', { ...opts, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  timeout = true;
  await assert.rejects(check(), { message: 'Surface verification failed in ffprobe' });
});
