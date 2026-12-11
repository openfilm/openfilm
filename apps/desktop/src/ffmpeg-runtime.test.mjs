import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractTarXz, fetchFfmpeg, ffmpegIn, sourceNote, unzipEntry } from './ffmpeg-runtime.mjs';
import { zipFiles } from '../../../packages/openfilm/studio/server/zip.mjs';

/** A response whose body comes in one piece. */
const answer = (bytes) => new Response(new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }), { headers: { 'content-length': String(bytes.length) } });

test('a build whose checksum is not the pinned one is not kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  const fetch = async () => answer(Buffer.from('not ffmpeg'));
  await assert.rejects(fetchFfmpeg(dir, { platform: 'darwin', arch: 'arm64', fetch }), /did not match its checksum/);
  assert.equal(ffmpegIn(dir, 'darwin'), false);
  await assert.rejects(fetchFfmpeg(dir, { platform: 'linux', arch: 'x64', fetch }), /did not match its checksum/);
  assert.equal(ffmpegIn(dir, 'linux'), false);
});

test('no build for a platform says so', async () => {
  await assert.rejects(fetchFfmpeg(mkdtempSync(join(tmpdir(), 'of-ffmpeg-')), { platform: 'freebsd', arch: 'x64' }), /no ffmpeg to download for freebsd-x64/);
});

test('a download that fails is tried again, three times in all', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  const asked = [];
  const fetch = async (url) => { asked.push(url.split('/').pop()); throw new TypeError('fetch failed'); };
  await assert.rejects(fetchFfmpeg(dir, { platform: 'win32', arch: 'x64', fetch }), /fetch failed/);
  assert.deepEqual(asked.filter((n) => n === 'ffmpeg-9.0.2-essentials_build.zip').length, 3, 'one archive, both programs in it');
  asked.length = 0;
  await assert.rejects(fetchFfmpeg(dir, { platform: 'linux', arch: 'x64', fetch }), /fetch failed/);
  assert.deepEqual(asked.filter((n) => n === 'ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1.tar.xz').length, 3, 'one Linux archive, both programs in it');
});

test('a download that stops coming is stopped and tried again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  let tries = 0;
  const fetch = async (url, { signal }) => {
    if (url.endsWith('ffmpeg-osx-x64')) tries++;
    /* fetch ends a body whose request is aborted with an error */
    return new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); } }));
  };
  await assert.rejects(fetchFfmpeg(dir, { platform: 'darwin', arch: 'x64', fetch, stallMs: 50 }), /stalled/);
  assert.equal(tries, 3);
});

test('the installer\'s copy has FFmpeg\'s license and where its source is', async () => {
  /* the programs themselves are the pinned builds: a stand-in with the pinned checksum is not to be had, so this
     checks the license files only, with the programs already there */
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  writeFileSync(join(dir, 'ffmpeg'), '');
  writeFileSync(join(dir, 'ffprobe'), '');
  const asked = [];
  const fetch = async (url) => { asked.push(url); return answer(Buffer.from('GPL v3 text')); };
  await fetchFfmpeg(dir, { platform: 'darwin', arch: 'arm64', license: true, fetch });
  assert.deepEqual(asked, ['https://raw.githubusercontent.com/FFmpeg/FFmpeg/n8.1.2/COPYING.GPLv3'], 'the license of the version it is, nothing else');
  assert.equal(readFileSync(join(dir, 'LICENSE'), 'utf8'), 'GPL v3 text');
  assert.match(readFileSync(join(dir, 'SOURCE'), 'utf8'), /^FFmpeg 8\.1\.2,[^]*ffmpeg-8\.1\.2\.tar\.xz/);
});

test('the Linux build says it is FFmpeg\'s git, built by BtbN, and where that source is', () => {
  const note = sourceNote('linux-x64');
  assert.match(note, /^FFmpeg n8\.1\.3-1018-g945159fc5b, BtbN's static GPL build/);
  assert.match(note, /Its source: https:\/\/github\.com\/FFmpeg\/FFmpeg\/commit\/945159fc5b, built by the scripts at https:\/\/github\.com\/BtbN\/FFmpeg-Builds\n$/);
  assert.doesNotMatch(note, /ffmpeg\.org\/releases/, 'not the release tarball it was not built from');
  assert.match(sourceNote('darwin-arm64'), /Its source: https:\/\/ffmpeg\.org\/releases\/ffmpeg-8\.1\.2\.tar\.xz\n$/);
});

test('a program comes out of a zip as it went in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  const program = Buffer.from('MZ'.repeat(5000));
  await zipFiles(join(dir, 'build.zip'), [{ name: 'build/LICENSE', data: Buffer.from('license') }, { name: 'build/bin/ffmpeg.exe', data: program }]);
  const zip = readFileSync(join(dir, 'build.zip'));
  assert.deepEqual(unzipEntry(zip, 'build/bin/ffmpeg.exe'), program);
  assert.equal(unzipEntry(zip, 'build/LICENSE').toString(), 'license');
  assert.throws(() => unzipEntry(zip, 'build/bin/ffprobe.exe'), /has no build\/bin\/ffprobe\.exe/);
  assert.throws(() => unzipEntry(Buffer.from('not a zip'), 'x'), /not a zip/);
});

test('requested files come out of a tar.xz archive once', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-tar-'));
  mkdirSync(join(dir, 'pkg', 'bin'), { recursive: true });
  const program = Buffer.from('#!/bin/sh\necho ffmpeg\n');
  writeFileSync(join(dir, 'pkg', 'LICENSE.txt'), 'GPLv3 license');
  writeFileSync(join(dir, 'pkg', 'bin', 'ffmpeg'), program);
  const archive = execFileSync('tar', ['-cJf', '-', '-C', dir, 'pkg']);
  const extracted = extractTarXz(archive, ['pkg/LICENSE.txt', 'pkg/bin/ffmpeg']);
  assert.equal(extracted.get('pkg/LICENSE.txt')?.toString(), 'GPLv3 license');
  assert.deepEqual(extracted.get('pkg/bin/ffmpeg'), program);
  assert.throws(() => extractTarXz(archive, ['pkg/bin/missing']), /has no/);
  assert.throws(() => extractTarXz(Buffer.from('not a tar'), ['pkg/LICENSE.txt']), /tar\.xz/);
});
