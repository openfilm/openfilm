import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { encoders } from 'openfilm/kernel/encoders';
import { lookKind, patches } from './browser-color.mjs';

const have = await encoders();
const main10 = process.platform === 'win32' && have.has('libx265')
  && execFileSync('ffmpeg', ['-hide_banner', '-h', 'encoder=libx265'], { encoding: 'utf8', windowsHide: true }).includes('yuv420p10le');

// The 1 s sample from the old 60-frame HEVC chart. HLG and PQ use the same
// 10-bit BT.2020 patch codes, but the browser must see different transfer tags.
const original = '427f9ffc3e14cd4000f6570aa38d55a43df6782a665ec2674d7bc7bb3c9ae512';
for (const transfer of ['arib-std-b67', 'smpte2084']) {
  test(`Windows Main 10 ${transfer} retains both copies of the original chart and its colour tags`, {
    skip: !main10 && 'requires Windows and 10-bit libx265',
  }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'film-hevc-patches-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const kind = lookKind({ codec_name: 'hevc', pix_fmt: 'yuv420p10le', color_range: 'tv',
      color_space: 'bt2020nc', color_primaries: 'bt2020', color_transfer: transfer });
    const { name } = await patches(kind, dir);
    const file = join(dir, name);
    const options = { encoding: 'utf8', windowsHide: true };
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=codec_tag_string,pix_fmt,color_range,color_space,color_primaries,color_transfer,avg_frame_rate,duration',
      '-of', 'json', file], options));
    const [s] = streams;
    assert.deepEqual([s.codec_tag_string, s.pix_fmt, s.color_range, s.color_space, s.color_primaries, s.color_transfer],
      ['hvc1', 'yuv420p10le', 'tv', 'bt2020nc', 'bt2020', transfer]);
    assert.deepEqual([s.avg_frame_rate, Number(s.duration)], ['1/1', 2]);
    const frames = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-pix_fmt', 'yuv420p10le', '-f', 'framehash', 'pipe:1'], options);
    assert.deepEqual(frames.trim().split('\n').filter(line => !line.startsWith('#')).map(line => line.split(',').at(-1).trim()),
      [original, original]);
  });
}

test('Windows VP9 calibration keeps the untagged SD source chart and both sample times', {
  skip: process.platform !== 'win32' || !have.has('libvpx-vp9'),
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'film-webm-patches-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const kind = lookKind({ codec_name: 'vp9', pix_fmt: 'yuv420p', height: 360 });
  const { name } = await patches(kind, dir);
  assert.equal(name, 'patches.webm');
  const frames = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, name),
    '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-f', 'framehash', 'pipe:1'], { encoding: 'utf8', windowsHide: true });
  const sample = '0fe1f0b0242a359c744437dc5f75e12dc4c4bae842afc965c97e4c661907580c';
  assert.match(frames, /#tb 0: 1\/1/);
  assert.deepEqual(frames.trim().split('\n').filter(line => !line.startsWith('#')).map(line => line.split(',').at(-1).trim()),
    [sample, sample]);
});

// SHA-256 of the decoded YUV planes at 1s in the original 60-frame BT.709 charts used to learn version 2 tables.
for (const [range, sample] of [
  ['tv', '65ad653110dbf3d9d03d96bbed75ba09c2452f9a0134648a92d7be0ccd4d5f7f'],
  ['pc', 'f967e2eb1caad2504204272ffff70c39f85a092cbc5048d91bccde2acb2d16f2'],
]) {
  test(`Windows 8-bit HEVC ${range} patches retain both lossless BT.709 samples and their presentation times`, {
    skip: process.platform !== 'win32' || !have.has('libx265'),
  }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'film-sdr-patches-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const pix = range === 'pc' ? 'yuvj420p' : 'yuv420p';
    const kind = lookKind({ codec_name: 'hevc', pix_fmt: pix, color_range: range,
      color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709' });
    const { name } = await patches(kind, dir);
    const frames = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, name),
      '-pix_fmt', pix, '-f', 'framehash', 'pipe:1'], { encoding: 'utf8', windowsHide: true });
    assert.match(frames, /#tb 0: 1\/1/);
    assert.deepEqual(frames.trim().split('\n').filter(line => !line.startsWith('#')).map(line => {
      const parts = line.split(',').map(x => x.trim());
      return [Number(parts[2]), parts.at(-1)];
    }), [[0, sample], [1, sample]]);
  });

  test(`H.264 ${range} patches encode just two frames, both identical to the previous sample`, {
    skip: !have.has('libx264') && 'no libx264',
  }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'film-patches-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const kind = lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', color_range: range,
      color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709' });
    const { name } = await patches(kind, dir);
    const frames = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, name),
      '-pix_fmt', range === 'pc' ? 'yuvj420p' : 'yuv420p', '-f', 'framehash', 'pipe:1'], { encoding: 'utf8' });
    assert.deepEqual(frames.trim().split('\n').filter(line => !line.startsWith('#')).map(line => line.split(',').at(-1).trim()),
      [sample, sample]);
  });
}
