import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { preparePreviewMatrix, readyPreviewMatrix, seekableCopies } from './seekable.mjs';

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
