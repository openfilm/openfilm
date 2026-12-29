import assert from 'node:assert/strict';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ffmpegGaps, ffmpegInputs, verifyFfmpegInputs } from './ffmpeg-inputs.mjs';

test('pinned inputs match the runtime for each FFmpeg family', () => {
  const mac = ffmpegInputs('darwin-arm64');
  assert.deepEqual(mac, ffmpegInputs('darwin-x64'));
  assert.equal(mac.filter(({ kind }) => kind === 'dependency').length, 7);
  const linux = ffmpegInputs('linux-x64');
  assert.equal(linux.filter(({ kind }) => kind === 'dependency').length, 120);
  assert.deepEqual(linux.filter(item => item.svnRoot).map(item => item.revision), ['7153', '2204']);
  const shared = mac.find(({ file }) => file.startsWith('shaka-x264-'));
  assert.ok(shared);
  assert.deepEqual(linux.find(({ file }) => file === shared.file), shared);
  assert.ok(linux.some(({ revision }) => revision === 'ced4f8eba3ba5dd431932cba17928f0dffdaeb2b'));
  const windows = ffmpegInputs('win32-x64');
  assert.match(windows.find(({ kind }) => kind === 'notice').member, /\/README\.txt$/);
  assert.ok(ffmpegGaps('win32-x64').length);
  windows[0].sha256 = 'modified';
  assert.notEqual(ffmpegInputs('win32-x64')[0].sha256, 'modified');
  assert.throws(() => ffmpegInputs('unknown'), /manifest/);
});

test('missing, truncated and replaced inputs all fail verification', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ffmpeg-inputs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const target = 'win32-x64';
  const first = ffmpegInputs(target)[0];
  const path = join(dir, first.file);
  await assert.rejects(verifyFfmpegInputs(dir, target), { code: 'ENOENT' });
  await writeFile(path, '');
  await assert.rejects(verifyFfmpegInputs(dir, target), /size/);
  await truncate(path, first.size);
  await assert.rejects(verifyFfmpegInputs(dir, target), /SHA-256/);
});
