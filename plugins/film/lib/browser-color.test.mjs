import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { encoders } from 'openfilm/kernel/encoders';
import { lookKind, patches } from './browser-color.mjs';

const have = await encoders();
// SHA-256 of the decoded YUV planes at 1s in the original 60-frame BT.709 charts used to learn version 2 tables.
for (const [range, sample] of [
  ['tv', '65ad653110dbf3d9d03d96bbed75ba09c2452f9a0134648a92d7be0ccd4d5f7f'],
  ['pc', 'f967e2eb1caad2504204272ffff70c39f85a092cbc5048d91bccde2acb2d16f2'],
]) {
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
